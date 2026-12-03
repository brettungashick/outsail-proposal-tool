'use client';

import { useState } from 'react';
import { BenchmarkStat, Citation, ReviewFinding, StandaloneReview } from '@/types';
import { formatCurrency } from '@/lib/utils';

interface StandaloneReviewSectionProps {
  review: StandaloneReview;
  vendorName: string;
}

const severityStyles: Record<string, { badge: string; label: string }> = {
  high: { badge: 'bg-red-100 text-red-700', label: 'High impact' },
  medium: { badge: 'bg-amber-100 text-amber-700', label: 'Medium' },
  low: { badge: 'bg-slate-100 text-slate-600', label: 'Low' },
};

const verdictStyles: Record<string, { badge: string; label: string }> = {
  above_market: { badge: 'bg-red-100 text-red-700', label: 'Above market' },
  in_range: { badge: 'bg-green-100 text-green-700', label: 'In range' },
  below_market: { badge: 'bg-green-100 text-green-700', label: 'Below market' },
  no_data: { badge: 'bg-slate-100 text-slate-600', label: 'No comparables' },
};

/** Rank high-impact findings first; the AI is asked to sort, but don't rely on it. */
const SEVERITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };

function sortFindings(findings: ReviewFinding[]): ReviewFinding[] {
  return [...findings].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3)
  );
}

function CitationNote({ citation }: { citation: Citation }) {
  const [open, setOpen] = useState(false);
  if (!citation.excerpt) return null;

  return (
    <div className="mt-2">
      <button
        onClick={() => setOpen(!open)}
        className="text-xs text-outsail-blue hover:text-outsail-blue-dark"
      >
        {open ? 'Hide source' : 'Show source'}
      </button>
      {open && (
        <blockquote className="mt-1.5 border-l-2 border-slate-200 pl-3 text-xs text-slate-500 italic">
          “{citation.excerpt}”
          {citation.documentName && (
            <span className="block mt-1 not-italic text-slate-400">— {citation.documentName}</span>
          )}
        </blockquote>
      )}
    </div>
  );
}

function FindingCard({ finding }: { finding: ReviewFinding }) {
  const severity = severityStyles[finding.severity] || severityStyles.low;

  return (
    <div className="border border-slate-200 rounded-lg p-4">
      <div className="flex items-start justify-between gap-3 mb-1.5">
        <p className="text-sm font-medium text-slate-900">{finding.title}</p>
        <div className="flex items-center gap-2 flex-shrink-0">
          {typeof finding.estimatedValue === 'number' && finding.estimatedValue !== 0 && (
            <span className="text-xs font-medium text-slate-700 whitespace-nowrap">
              {formatCurrency(Math.abs(finding.estimatedValue))}/yr
            </span>
          )}
          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${severity.badge}`}>
            {severity.label}
          </span>
        </div>
      </div>
      <p className="text-sm text-slate-600 leading-relaxed">{finding.detail}</p>
      {finding.citation && <CitationNote citation={finding.citation} />}
    </div>
  );
}

function FindingsBlock({
  title,
  description,
  findings,
  headerClass,
  titleClass,
  descriptionClass,
  emptyMessage,
}: {
  title: string;
  description: string;
  findings: ReviewFinding[];
  headerClass: string;
  titleClass: string;
  descriptionClass: string;
  emptyMessage: string;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className={`px-6 py-4 border-b ${headerClass}`}>
        <h3 className={`font-semibold ${titleClass}`}>{title}</h3>
        <p className={`text-xs mt-0.5 ${descriptionClass}`}>{description}</p>
      </div>
      <div className="p-6 space-y-3">
        {findings.length === 0 ? (
          <p className="text-sm text-slate-400">{emptyMessage}</p>
        ) : (
          sortFindings(findings).map((finding, i) => (
            <FindingCard key={finding.id || `finding-${i}`} finding={finding} />
          ))
        )}
      </div>
    </div>
  );
}

function BenchmarkRow({ stat }: { stat: BenchmarkStat }) {
  const verdict = verdictStyles[stat.verdict] || verdictStyles.no_data;

  return (
    <div className="border border-slate-200 rounded-lg p-4">
      <div className="flex items-start justify-between gap-3 mb-2">
        <p className="text-sm font-medium text-slate-900">{stat.metric}</p>
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium flex-shrink-0 ${verdict.badge}`}>
          {verdict.label}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 mb-2">
        <div>
          <p className="text-xs text-slate-400">This quote</p>
          <p className="text-sm font-semibold text-slate-900">{stat.thisQuote || '—'}</p>
        </div>
        <div>
          <p className="text-xs text-slate-400">Comparable deals</p>
          <p className="text-sm text-slate-700">{stat.benchmark || 'No data'}</p>
        </div>
      </div>
      {stat.detail && <p className="text-sm text-slate-600 leading-relaxed">{stat.detail}</p>}
    </div>
  );
}

export default function StandaloneReviewSection({
  review,
  vendorName,
}: StandaloneReviewSectionProps) {
  const leverTotal = review.negotiationLevers.reduce(
    (sum, lever) => sum + (typeof lever.estimatedValue === 'number' ? Math.abs(lever.estimatedValue) : 0),
    0
  );

  return (
    <div className="space-y-6">
      <FindingsBlock
        title="1. Cost Nuances & Fine Print"
        description={`Terms in ${vendorName}'s quote that change what the client actually pays`}
        findings={review.costNuances}
        headerClass="bg-blue-50 border-blue-200"
        titleClass="text-blue-900"
        descriptionClass="text-blue-700"
        emptyMessage="No cost-altering terms were found in the quote."
      />

      <FindingsBlock
        title="2. Missing from This Quote"
        description="Line items a complete quote usually carries that this one doesn't price"
        findings={review.missingItems}
        headerClass="bg-amber-50 border-amber-200"
        titleClass="text-amber-900"
        descriptionClass="text-amber-700"
        emptyMessage="Nothing obvious is missing — the quote covers the usual line items."
      />

      <FindingsBlock
        title="3. Negotiation Levers"
        description={
          leverTotal > 0
            ? `Ranked by likely savings — up to ${formatCurrency(leverTotal)}/yr identified`
            : 'Specific asks, ranked by likely savings'
        }
        findings={review.negotiationLevers}
        headerClass="bg-green-50 border-green-200"
        titleClass="text-green-900"
        descriptionClass="text-green-700"
        emptyMessage="No negotiation levers were identified from this quote."
      />

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 bg-purple-50 border-b border-purple-200">
          <h3 className="font-semibold text-purple-900">4. Benchmark Context</h3>
          <p className="text-xs text-purple-700 mt-0.5">
            This quote measured against comparable completed projects
          </p>
        </div>
        <div className="p-6 space-y-3">
          {review.benchmarks.length === 0 ? (
            <p className="text-sm text-slate-400">No benchmark comparison was produced.</p>
          ) : (
            review.benchmarks.map((stat, i) => (
              <BenchmarkRow key={`${stat.metric}-${i}`} stat={stat} />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
