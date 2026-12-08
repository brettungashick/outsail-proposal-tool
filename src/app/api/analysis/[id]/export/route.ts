import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, requireAnalysisAccess } from '@/lib/access';
import { prisma } from '@/lib/prisma';
import { StandaloneReview } from '@/types';
import { generateExcelBuffer } from '@/lib/export-excel';
import { generatePdfBuffer } from '@/lib/export-pdf';

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const hasAccess = await requireAnalysisAccess(params.id, user.id, user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Analysis not found' }, { status: 404 });
  }

  const format = req.nextUrl.searchParams.get('format') || 'excel';

  const analysis = await prisma.analysis.findUnique({
    where: { id: params.id },
    include: { project: true },
  });

  if (!analysis) {
    return NextResponse.json({ error: 'Analysis not found' }, { status: 404 });
  }

  const comparisonData = JSON.parse(analysis.comparisonData);
  const standardizationNotes = analysis.standardizationNotes
    ? JSON.parse(analysis.standardizationNotes)
    : [];
  const vendorNotes = analysis.vendorNotes ? JSON.parse(analysis.vendorNotes) : {};
  const nextSteps = analysis.nextSteps ? JSON.parse(analysis.nextSteps) : [];
  const citations = analysis.citations ? JSON.parse(analysis.citations) : [];
  const projectName = analysis.project.name;
  // The deliverable is addressed to the client, so the header leads with their
  // name and keeps the internal project name as supporting detail.
  const clientName = analysis.project.clientName || projectName;

  // Standalone analyses carry a review layer; comparisons leave this null and
  // the exporters fall back to their original output.
  let review: StandaloneReview | null = null;
  if (analysis.reviewData) {
    try {
      review = JSON.parse(analysis.reviewData) as StandaloneReview;
    } catch {
      review = null;
    }
  }
  const docLabel = review ? 'Review' : 'Comparison';

  // Vendor brand colours identify the columns in the PDF. A vendor with no
  // colour set falls back to a palette inside the exporter.
  let vendorColors: Record<string, string> = {};
  try {
    const vendors = await prisma.vendor.findMany({ select: { name: true, accentColor: true } });
    vendorColors = Object.fromEntries(
      vendors.filter((v) => v.accentColor).map((v) => [v.name, v.accentColor as string])
    );
  } catch (error) {
    // Colour is decoration; never fail an export over it.
    console.error('[export] could not load vendor colours:', error);
  }

  try {
    if (format === 'pdf') {
      const buffer = generatePdfBuffer(
        comparisonData,
        standardizationNotes,
        vendorNotes,
        nextSteps,
        citations,
        projectName,
        review,
        clientName,
        vendorColors
      );
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${projectName} - ${docLabel}.pdf"`,
        },
      });
    } else {
      const buffer = await generateExcelBuffer(
        comparisonData,
        standardizationNotes,
        vendorNotes,
        nextSteps,
        citations,
        projectName,
        review,
        clientName
      );
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${projectName} - ${docLabel}.xlsx"`,
        },
      });
    }
  } catch (error) {
    console.error('Export error:', error);
    return NextResponse.json({ error: 'Export failed' }, { status: 500 });
  }
}
