/**
 * Advisory-labeled handoff report export.
 *
 * Serialization is pure so it can be unit-tested; the DOM write happens only
 * in downloadHandoffReport.
 */

import { ADVISORY_CONTEXT, ADVISORY_LABEL } from './advisoryLabel';
import { buildTimestampedFilename, downloadBlob } from './download';

export interface HandoffExportMeta {
  agency: string;
  generatedAt: Date;
}

/**
 * Pure: serialize a structured handoff report into a downloadable Markdown
 * document whose first line is the verbatim advisory label.
 */
export function serializeHandoffReport(report: string, meta: HandoffExportMeta): string {
  const lines = [
    ADVISORY_LABEL,
    '',
    ADVISORY_CONTEXT,
    `AGENCY: ${meta.agency.toUpperCase()}   GENERATED: ${meta.generatedAt.toISOString()} (UTC)`,
    '',
    '---',
    '',
    report.trim(),
  ];
  return lines.join('\n') + '\n';
}

export function buildHandoffReportFilename(now: Date): string {
  return buildTimestampedFilename('handoff-report', 'md', now);
}

/** DOM edge: serialize and trigger the browser download. Returns the filename. */
export function downloadHandoffReport(report: string, meta: HandoffExportMeta): string {
  const content = serializeHandoffReport(report, meta);
  const filename = buildHandoffReportFilename(meta.generatedAt);
  downloadBlob(new Blob([content], { type: 'text/markdown;charset=utf-8' }), filename);
  return filename;
}
