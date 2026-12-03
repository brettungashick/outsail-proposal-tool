import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, requireAnalysisAccess } from '@/lib/access';
import { prisma } from '@/lib/prisma';
import {
  generateComparison,
  generateIncumbentComparison,
  generateStandaloneReview,
  isApiKeyConfigured,
} from '@/lib/claude';
import { AnalysisResult, ParsedProposal } from '@/types';
import { validateBody, analysisFinalizeSchema } from '@/lib/schemas';
import { formatAdvisorAnswers } from '@/lib/advisor-context';
import { normalizeProjectType } from '@/lib/project-mode';
import { formatBenchmarkContext, loadBenchmarkContext } from '@/lib/benchmark-context';

// Generating the comparison is a single large Claude call — give it headroom so
// the function isn't killed mid-flight, which would leave the analysis stuck.
export const maxDuration = 300;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;

  const hasAccess = await requireAnalysisAccess(id, user.id, user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Analysis not found' }, { status: 404 });
  }

  const analysis = await prisma.analysis.findUnique({
    where: { id },
    include: { project: true },
  });

  if (!analysis) {
    return NextResponse.json({ error: 'Analysis not found' }, { status: 404 });
  }

  if (analysis.status !== 'clarifying') {
    return NextResponse.json({ error: 'Analysis is not in clarifying state' }, { status: 400 });
  }

  if (!isApiKeyConfigured()) {
    return NextResponse.json(
      { error: 'Anthropic API key is not configured.' },
      { status: 503 }
    );
  }

  const body = await req.json();
  const validated = validateBody(analysisFinalizeSchema, body);
  if (!validated.success) return validated.response;
  const { answers } = validated.data;

  // Save advisor answers and transition to finalizing
  await prisma.analysis.update({
    where: { id },
    data: {
      advisorAnswers: JSON.stringify(answers),
      status: 'finalizing',
      analysisProgress: JSON.stringify({
        stage: 'queued',
        message: 'Finalization queued...',
      }),
    },
  });

  await prisma.project.update({
    where: { id: analysis.projectId },
    data: { status: 'analyzing' },
  });

  // Generate the comparison inline. A serverless "fire-and-forget" background
  // fetch is unreliable (the function can be frozen before the request is
  // dispatched), so we run it here within maxDuration and let the client await.
  const projectType = normalizeProjectType(analysis.project.projectType);
  const isStandalone = projectType === 'standalone';
  const isVsIncumbent = projectType === 'vs_incumbent';

  try {
    await prisma.analysis.update({
      where: { id },
      data: {
        analysisProgress: JSON.stringify({
          stage: 'generating',
          message: isStandalone
            ? 'Reviewing the proposal...'
            : isVsIncumbent
              ? 'Comparing current spend against the proposals...'
              : 'Generating comparison table...',
        }),
      },
    });

    const parsedProposals: ParsedProposal[] = JSON.parse(analysis.parsedProposals || '[]');
    const advisorContext = formatAdvisorAnswers(answers, analysis.clarifyingQuestions);

    let analysisResult: AnalysisResult;
    let reviewData: string | null = null;

    if (isStandalone && parsedProposals.length > 0) {
      // With no second vendor on the table, the firm's own completed deals are
      // the only honest reference point for whether this quote is priced well.
      const benchmarks = await loadBenchmarkContext({
        subjectVendors: parsedProposals.map((p) => p.vendorName),
        subjectHeadcount: parsedProposals[0].headcount,
        excludeProjectId: analysis.projectId,
      });

      const standalone = await generateStandaloneReview(parsedProposals[0], {
        advisorContext,
        benchmarkContext: formatBenchmarkContext(benchmarks),
      });
      analysisResult = standalone;
      reviewData = JSON.stringify(standalone.review);
    } else if (isVsIncumbent && analysis.project.incumbentVendor) {
      analysisResult = await generateIncumbentComparison(
        parsedProposals,
        analysis.project.incumbentVendor,
        advisorContext
      );
    } else {
      analysisResult = await generateComparison(parsedProposals, advisorContext);
    }

    await prisma.analysis.update({
      where: { id },
      data: {
        status: 'complete',
        comparisonData: JSON.stringify(analysisResult.comparisonTable),
        standardizationNotes: JSON.stringify(analysisResult.standardizationNotes),
        vendorNotes: JSON.stringify(analysisResult.vendorNotes),
        nextSteps: JSON.stringify(analysisResult.nextSteps),
        citations: JSON.stringify(analysisResult.citations),
        reviewData,
        analysisProgress: JSON.stringify({ stage: 'complete', message: 'Analysis complete' }),
      },
    });

    await prisma.project.update({
      where: { id: analysis.projectId },
      data: { status: 'complete' },
    });

    return NextResponse.json({ id, status: 'complete' }, { status: 200 });
  } catch (error: unknown) {
    console.error('Finalization error:', error);
    await prisma.analysis.update({
      where: { id },
      data: {
        status: 'clarifying',
        analysisProgress: JSON.stringify({
          stage: 'error',
          message: error instanceof Error ? error.message : 'Finalization failed',
        }),
      },
    });
    await prisma.project.update({
      where: { id: analysis.projectId },
      data: { status: 'clarifying' },
    });

    const message = error instanceof Error ? error.message : 'Finalization failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
