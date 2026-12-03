'use client';

import { useState, useRef } from 'react';
import { ComparisonTable as ComparisonTableType, TableSection, DiscountToggles, HiddenRows, CellStatus } from '@/types';
import EditableCell from './EditableCell';

interface ComparisonTableProps {
  data: ComparisonTableType;
  isEditable: boolean;
  onCellEdit: (
    sectionIndex: number,
    rowIndex: number,
    vendorIndex: number,
    newDisplay: string,
    newAmount: number | null
  ) => void;
  discountToggles?: DiscountToggles;
  onDiscountToggle?: (vendorName: string, discountId: string, enabled: boolean) => void;
  hiddenRows?: HiddenRows;
  onToggleHidden?: (rowId: string) => void;
  vendorColors?: Record<string, string>;
  vendorLogos?: Record<string, string>;
  onAddRow?: (sectionIndex: number) => void;
  onDeleteRow?: (sectionIndex: number, rowIndex: number) => void;
  onHeadcountChange?: (newHeadcount: number) => void;
  onRowLabelEdit?: (sectionIndex: number, rowIndex: number, newLabel: string) => void;
  onCellStatusChange?: (sectionIndex: number, rowIndex: number, vendorIndex: number, newStatus: CellStatus) => void;
  onRowReorder?: (sectionIndex: number, fromIndex: number, toIndex: number) => void;
  onClearOverride?: (sectionIndex: number, rowIndex: number, vendorIndex: number) => void;
  onAuditClick?: (sectionIndex: number, rowIndex: number, vendorIndex: number) => void;
  headcountGrowthY2?: number;
  headcountGrowthY3?: number;
  onHeadcountGrowthChange?: (year: 2 | 3, percent: number) => void;
  /** vs_incumbent: which column holds today's spend. */
  incumbentIndex?: number;
  incumbentUpliftY2?: number;
  incumbentUpliftY3?: number;
  onIncumbentUpliftChange?: (year: 2 | 3, percent: number) => void;
}

const TOTALS_SECTION = 'Totals';

export default function ComparisonTable({
  data,
  isEditable,
  onCellEdit,
  discountToggles,
  onDiscountToggle,
  hiddenRows,
  onToggleHidden,
  vendorColors,
  vendorLogos,
  onAddRow,
  onDeleteRow,
  onHeadcountChange,
  onRowLabelEdit,
  onCellStatusChange,
  onRowReorder,
  onClearOverride,
  onAuditClick,
  headcountGrowthY2,
  headcountGrowthY3,
  onHeadcountGrowthChange,
  incumbentIndex,
  incumbentUpliftY2,
  incumbentUpliftY3,
  onIncumbentUpliftChange,
}: ComparisonTableProps) {
  const hasIncumbent = typeof incumbentIndex === 'number' && incumbentIndex >= 0;
  const sectionColors: Record<string, string> = {
    'Software Fees (Recurring)': 'bg-blue-600',
    'Implementation Fees (One-Time)': 'bg-emerald-600',
    'Service Fees (Recurring)': 'bg-purple-600',
    Discounts: 'bg-amber-600',
    Totals: 'bg-slate-800',
  };

  return (
    <div className="overflow-x-auto">
      {/* Vendor header cards */}
      <div className="flex gap-4 mb-4 pl-64">
        {data.vendors.map((vendor) => {
          const color = vendorColors?.[vendor] || '#4F46E5';
          const logo = vendorLogos?.[vendor];
          return (
            <div
              key={vendor}
              className="flex-1 min-w-[160px] bg-white rounded-xl border border-slate-200 p-4 text-center"
            >
              {logo ? (
                <div className="w-10 h-10 rounded-lg mx-auto mb-2 flex items-center justify-center overflow-hidden border border-slate-200 bg-white">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={logo} alt={vendor} className="max-w-full max-h-full object-contain" />
                </div>
              ) : (
                <div
                  className="w-10 h-10 rounded-lg mx-auto mb-2 flex items-center justify-center text-white font-bold text-sm"
                  style={{ backgroundColor: color }}
                >
                  {vendor.substring(0, 2).toUpperCase()}
                </div>
              )}
              <p className="text-sm font-semibold text-slate-900">{vendor}</p>
              {hasIncumbent && data.vendors.indexOf(vendor) === incumbentIndex && (
                <span className="mt-1 inline-block text-xs bg-slate-800 text-white px-2 py-0.5 rounded-full">
                  Current
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* Year 2/3 headcount growth controls */}
      {onHeadcountGrowthChange && isEditable && (
        <div className="flex items-center gap-4 mb-3 px-1 text-sm">
          <span className="text-slate-500 text-xs font-medium">Headcount Growth:</span>
          <label className="flex items-center gap-1.5 text-slate-600 text-xs">
            Year 2
            <input
              type="number"
              value={headcountGrowthY2 ?? 0}
              onChange={(e) => onHeadcountGrowthChange(2, parseFloat(e.target.value) || 0)}
              className="w-16 px-1.5 py-1 border border-slate-300 rounded text-xs text-center focus:ring-1 focus:ring-blue-400 outline-none"
              step="1"
              min="0"
            />
            %
          </label>
          <label className="flex items-center gap-1.5 text-slate-600 text-xs">
            Year 3
            <input
              type="number"
              value={headcountGrowthY3 ?? 0}
              onChange={(e) => onHeadcountGrowthChange(3, parseFloat(e.target.value) || 0)}
              className="w-16 px-1.5 py-1 border border-slate-300 rounded text-xs text-center focus:ring-1 focus:ring-blue-400 outline-none"
              step="1"
              min="0"
            />
            %
          </label>
        </div>
      )}

      {/* Renewal uplift — what it costs to stay, not just to switch */}
      {hasIncumbent && onIncumbentUpliftChange && isEditable && (
        <div className="flex items-center gap-4 mb-3 px-1 text-sm flex-wrap">
          <span className="text-slate-500 text-xs font-medium">
            {data.vendors[incumbentIndex as number]} Renewal Uplift:
          </span>
          {([2, 3] as const).map((year) => (
            <label key={year} className="flex items-center gap-1.5 text-slate-600 text-xs">
              Year {year}
              <input
                type="number"
                value={(year === 2 ? incumbentUpliftY2 : incumbentUpliftY3) ?? 0}
                onChange={(e) =>
                  onIncumbentUpliftChange(year, parseFloat(e.target.value) || 0)
                }
                className="w-16 px-1.5 py-1 border border-slate-300 rounded text-xs text-center focus:ring-1 focus:ring-blue-400 outline-none"
                step="1"
                min="0"
              />
              %
            </label>
          ))}
          <span className="text-xs text-slate-400">
            Rate increase assumed at renewal, applied to the current column only
          </span>
        </div>
      )}

      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-slate-100">
            <th className="px-4 py-3 text-left text-sm font-semibold text-slate-700 border border-slate-200 w-64">
              Category
            </th>
            {data.vendors.map((vendor, vendorIdx) => (
              <th
                key={vendor}
                className={`px-4 py-3 text-center text-sm font-semibold text-slate-700 border border-slate-200 min-w-[180px] ${
                  hasIncumbent && vendorIdx === incumbentIndex ? 'bg-slate-200' : ''
                }`}
              >
                {vendor}
                {hasIncumbent && vendorIdx === incumbentIndex && (
                  <span className="block text-xs font-normal text-slate-500">Current spend</span>
                )}
              </th>
            ))}
          </tr>
          {data.normalizedHeadcount > 0 && (
            <HeadcountRow
              headcount={data.normalizedHeadcount}
              vendorCount={data.vendors.length}
              isEditable={isEditable && !!onHeadcountChange}
              onHeadcountChange={onHeadcountChange}
            />
          )}
        </thead>
        <tbody>
          {data.sections.map((section, sectionIdx) => (
            <SectionBlock
              key={section.name}
              section={section}
              sectionIndex={sectionIdx}
              vendors={data.vendors}
              headerColor={sectionColors[section.name] || 'bg-slate-600'}
              isEditable={isEditable}
              onCellEdit={onCellEdit}
              discountToggles={discountToggles}
              onDiscountToggle={onDiscountToggle}
              hiddenRows={hiddenRows}
              onToggleHidden={onToggleHidden}
              onAddRow={onAddRow}
              onDeleteRow={onDeleteRow}
              onRowLabelEdit={onRowLabelEdit}
              onCellStatusChange={onCellStatusChange}
              onRowReorder={onRowReorder}
              onClearOverride={onClearOverride}
              onAuditClick={onAuditClick}
              incumbentIndex={hasIncumbent ? incumbentIndex : undefined}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HeadcountRow({
  headcount,
  vendorCount,
  isEditable,
  onHeadcountChange,
}: {
  headcount: number;
  vendorCount: number;
  isEditable: boolean;
  onHeadcountChange?: (newHeadcount: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(headcount));

  const handleSave = () => {
    setEditing(false);
    const parsed = parseInt(draft.replace(/[^0-9]/g, ''), 10);
    if (!isNaN(parsed) && parsed > 0 && parsed !== headcount) {
      onHeadcountChange?.(parsed);
    } else {
      setDraft(String(headcount));
    }
  };

  return (
    <tr className="bg-slate-50">
      <td className="px-4 py-1.5 text-xs text-slate-500 border border-slate-200">
        Normalized to
      </td>
      {Array.from({ length: vendorCount }).map((_, i) => (
        <td
          key={i}
          className="px-4 py-1.5 text-xs text-slate-500 border border-slate-200 text-center"
        >
          {isEditable && editing ? (
            <input
              className="w-20 px-1.5 py-0.5 text-xs text-center border border-blue-300 rounded bg-white focus:outline-none focus:ring-1 focus:ring-blue-400"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={handleSave}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSave();
                if (e.key === 'Escape') {
                  setDraft(String(headcount));
                  setEditing(false);
                }
              }}
              autoFocus={i === 0}
            />
          ) : (
            <span
              className={isEditable ? 'cursor-pointer hover:underline' : ''}
              onClick={() => {
                if (isEditable) {
                  setDraft(String(headcount));
                  setEditing(true);
                }
              }}
            >
              {headcount} employees
            </span>
          )}
        </td>
      ))}
    </tr>
  );
}

function SectionBlock({
  section,
  sectionIndex,
  vendors,
  headerColor,
  isEditable,
  onCellEdit,
  discountToggles,
  onDiscountToggle,
  hiddenRows,
  onToggleHidden,
  onAddRow,
  onDeleteRow,
  onRowLabelEdit,
  onCellStatusChange,
  onRowReorder,
  onClearOverride,
  onAuditClick,
  incumbentIndex,
}: {
  section: TableSection;
  sectionIndex: number;
  vendors: string[];
  headerColor: string;
  isEditable: boolean;
  onCellEdit: (si: number, ri: number, vi: number, display: string, amount: number | null) => void;
  discountToggles?: DiscountToggles;
  onDiscountToggle?: (vendorName: string, discountId: string, enabled: boolean) => void;
  hiddenRows?: HiddenRows;
  onToggleHidden?: (rowId: string) => void;
  onAddRow?: (sectionIndex: number) => void;
  onDeleteRow?: (sectionIndex: number, rowIndex: number) => void;
  onRowLabelEdit?: (sectionIndex: number, rowIndex: number, newLabel: string) => void;
  onCellStatusChange?: (si: number, ri: number, vi: number, newStatus: CellStatus) => void;
  onRowReorder?: (sectionIndex: number, fromIndex: number, toIndex: number) => void;
  onClearOverride?: (si: number, ri: number, vi: number) => void;
  onAuditClick?: (si: number, ri: number, vi: number) => void;
  incumbentIndex?: number;
}) {
  const isDiscountSection = section.name === 'Discounts';
  const isTotalsSection = section.name === TOTALS_SECTION;
  const dragRowIdx = useRef<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  return (
    <>
      <tr>
        <td
          colSpan={vendors.length + 1}
          className={`px-4 py-2.5 text-sm font-semibold text-white ${headerColor}`}
        >
          <div className="flex items-center justify-between">
            <span>{section.name}</span>
            {isEditable && !isTotalsSection && onAddRow && (
              <button
                onClick={() => onAddRow(sectionIndex)}
                className="text-white/70 hover:text-white text-xs font-medium transition"
                title={`Add row to ${section.name}`}
              >
                + Add
              </button>
            )}
          </div>
        </td>
      </tr>
      {section.rows.map((row, rowIdx) => {
        const isDiscountRow = row.isDiscount;
        const isComputed = row.isSubtotal || row.isSectionSubtotal || row.isPepm || isTotalsSection;
        const canEditCell = isEditable && !row.isSectionSubtotal;
        const canDelete = isEditable && !row.isSubtotal && !row.isSectionSubtotal && !isTotalsSection;
        const isRowHidden = hiddenRows?.[row.id] === true;
        const canDrag = isEditable && !row.isSubtotal && !row.isSectionSubtotal && !isTotalsSection && !!onRowReorder;

        return (
          <tr
            key={row.id}
            draggable={canDrag}
            onDragStart={(e) => {
              if (!canDrag) return;
              dragRowIdx.current = rowIdx;
              e.dataTransfer.effectAllowed = 'move';
              (e.currentTarget as HTMLElement).style.opacity = '0.5';
            }}
            onDragEnd={(e) => {
              (e.currentTarget as HTMLElement).style.opacity = '1';
              dragRowIdx.current = null;
              setDragOverIdx(null);
            }}
            onDragOver={(e) => {
              if (dragRowIdx.current === null || row.isSubtotal) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverIdx !== rowIdx) setDragOverIdx(rowIdx);
            }}
            onDragLeave={() => {
              if (dragOverIdx === rowIdx) setDragOverIdx(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverIdx(null);
              if (dragRowIdx.current !== null && dragRowIdx.current !== rowIdx && !row.isSubtotal) {
                onRowReorder?.(sectionIndex, dragRowIdx.current, rowIdx);
              }
              dragRowIdx.current = null;
            }}
            className={`group ${
              dragOverIdx === rowIdx ? 'border-t-2 border-t-blue-400' : ''
            } ${
              isRowHidden
                ? 'opacity-40 bg-slate-50/50'
                : row.isSectionSubtotal
                  ? 'bg-slate-100 font-semibold'
                  : row.isSubtotal
                    ? 'bg-slate-50 font-semibold'
                    : row.isPepm
                      ? 'bg-blue-50/50 text-blue-600 text-xs italic'
                      : row.isDelta
                        ? 'bg-slate-50 font-semibold'
                        : isDiscountRow
                          ? 'bg-amber-50/30'
                          : 'hover:bg-slate-50/50'
            }`}
          >
            <td className="px-4 py-2 border border-slate-200 text-sm text-slate-700">
              <div className="flex items-center gap-2">
                {canDrag && (
                  <span className="opacity-0 group-hover:opacity-100 cursor-grab active:cursor-grabbing text-slate-400 flex-shrink-0">
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="9" cy="5" r="1.5" /><circle cx="15" cy="5" r="1.5" />
                      <circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" />
                      <circle cx="9" cy="19" r="1.5" /><circle cx="15" cy="19" r="1.5" />
                    </svg>
                  </span>
                )}
                {canDelete && onDeleteRow && (
                  <button
                    onClick={() => onDeleteRow(sectionIndex, rowIdx)}
                    className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-600 flex-shrink-0 transition"
                    title="Delete row"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
                {isEditable && !row.isSubtotal && !row.isSectionSubtotal && !isTotalsSection && onToggleHidden && (
                  <button
                    onClick={() => onToggleHidden(row.id)}
                    className={`opacity-0 group-hover:opacity-100 flex-shrink-0 transition ${
                      isRowHidden ? 'text-slate-500 !opacity-100' : 'text-slate-400 hover:text-slate-600'
                    }`}
                    title={isRowHidden ? 'Show row' : 'Hide row'}
                  >
                    {isRowHidden ? (
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                      </svg>
                    ) : (
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                    )}
                  </button>
                )}
                {canEditCell && onRowLabelEdit ? (
                  <EditableRowLabel
                    label={row.label}
                    isHidden={isRowHidden}
                    onSave={(newLabel) => onRowLabelEdit(sectionIndex, rowIdx, newLabel)}
                  />
                ) : (
                  <span className={isRowHidden ? 'line-through' : ''}>{row.label}</span>
                )}
                {isDiscountSection && isDiscountRow && onDiscountToggle && (
                  <DiscountToggleButtons
                    rowId={row.id}
                    vendors={vendors}
                    discountToggles={discountToggles}
                    onToggle={onDiscountToggle}
                  />
                )}
              </div>
            </td>
            {row.values.map((val, vendorIdx) => {
              let isToggledOff = false;
              if (isDiscountSection && isDiscountRow && discountToggles) {
                const vendorName = vendors[vendorIdx];
                const toggleState = discountToggles[vendorName]?.[row.id];
                if (toggleState === false) {
                  isToggledOff = true;
                }
              }

              // On a delta row, tint by direction: green saves money against
              // today's spend, red costs more. The baseline column has no
              // amount and stays neutral.
              let deltaTone = '';
              if (row.isDelta && typeof val.amount === 'number' && vendorIdx !== incumbentIndex) {
                if (val.amount < 0) deltaTone = 'bg-green-50';
                else if (val.amount > 0) deltaTone = 'bg-red-50';
              }

              return (
                <td
                  key={vendorIdx}
                  className={`border border-slate-200 ${deltaTone} ${isToggledOff ? 'opacity-40 line-through' : ''}`}
                >
                  <EditableCell
                    value={val.display}
                    isEditable={canEditCell}
                    isConfirmed={val.isConfirmed}
                    isComputed={isComputed}
                    isManualOverride={val.isManualOverride === true}
                    note={val.note}
                    status={val.status}
                    audit={val.audit}
                    citation={val.citation}
                    onSave={(newDisplay, newAmount) =>
                      onCellEdit(sectionIndex, rowIdx, vendorIdx, newDisplay, newAmount)
                    }
                    onStatusChange={onCellStatusChange
                      ? (newStatus) => onCellStatusChange(sectionIndex, rowIdx, vendorIdx, newStatus)
                      : undefined
                    }
                    onClearOverride={onClearOverride
                      ? () => onClearOverride(sectionIndex, rowIdx, vendorIdx)
                      : undefined
                    }
                    onAuditClick={onAuditClick
                      ? () => onAuditClick(sectionIndex, rowIdx, vendorIdx)
                      : undefined
                    }
                  />
                </td>
              );
            })}
          </tr>
        );
      })}
    </>
  );
}

function EditableRowLabel({
  label,
  isHidden,
  onSave,
}: {
  label: string;
  isHidden: boolean;
  onSave: (newLabel: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);

  const handleSave = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== label) {
      onSave(trimmed);
    } else {
      setDraft(label);
    }
  };

  if (editing) {
    return (
      <input
        className="px-1.5 py-0.5 text-sm border border-blue-400 rounded bg-white focus:outline-none focus:ring-1 focus:ring-blue-400 min-w-[120px]"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={handleSave}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleSave();
          if (e.key === 'Escape') {
            setDraft(label);
            setEditing(false);
          }
        }}
        autoFocus
      />
    );
  }

  return (
    <span
      className={`cursor-pointer hover:underline hover:text-blue-600 ${isHidden ? 'line-through' : ''}`}
      onClick={() => {
        setDraft(label);
        setEditing(true);
      }}
      title="Click to rename"
    >
      {label}
    </span>
  );
}

function DiscountToggleButtons({
  rowId,
  vendors,
  discountToggles,
  onToggle,
}: {
  rowId: string;
  vendors: string[];
  discountToggles?: DiscountToggles;
  onToggle: (vendorName: string, discountId: string, enabled: boolean) => void;
}) {
  return (
    <div className="flex gap-1 ml-2">
      {vendors.map((vendor) => {
        const isEnabled = discountToggles?.[vendor]?.[rowId] !== false;
        return (
          <button
            key={vendor}
            onClick={() => onToggle(vendor, rowId, !isEnabled)}
            className={`w-5 h-5 rounded text-xs font-bold transition ${
              isEnabled
                ? 'bg-amber-500 text-white'
                : 'bg-slate-200 text-slate-400'
            }`}
            title={`${isEnabled ? 'Disable' : 'Enable'} discount for ${vendor}`}
          >
            {vendor.charAt(0)}
          </button>
        );
      })}
    </div>
  );
}
