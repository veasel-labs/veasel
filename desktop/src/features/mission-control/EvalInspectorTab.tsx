import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useSessionContext } from '../../shell/useSessionContext';
import type {
  EvalGradeReport,
  EvalOtlpExportResponse,
  EvalScoreReport,
  EvalTraceSummary,
} from '../../lib/api/contracts';
import {
  Button,
  ButtonRow,
  ErrorState,
  Field,
  KeyValue,
  Mono,
  Panel,
  StatusBadge,
  Table,
  TextArea,
  TextInput,
  useReceipts,
} from '../../ui';
import { exportEval, gradeEval, inspectEval, scoreEval } from './missionControlApi';
import styles from './missionControl.module.css';

export function EvalInspectorTab() {
  const { context } = useSessionContext();
  const { push: pushReceipt } = useReceipts();

  const scopedProjectId = context.project?.trim() ?? '';
  const [sessionId, setSessionId] = useState('');
  const [projectId, setProjectId] = useState(scopedProjectId);
  useEffect(() => {
    setProjectId(scopedProjectId);
  }, [scopedProjectId]);
  const [tracePath, setTracePath] = useState('');
  const [traceJson, setTraceJson] = useState('');
  const [suitePath, setSuitePath] = useState('');
  const [suiteJson, setSuiteJson] = useState('');
  const [caseId, setCaseId] = useState('');
  const [kValue, setKValue] = useState('3');
  const [requiredTools, setRequiredTools] = useState('');
  const [requireCompleted, setRequireCompleted] = useState(true);

  const [summary, setSummary] = useState<EvalTraceSummary | null>(null);
  const [gradeReport, setGradeReport] = useState<EvalGradeReport | null>(null);
  const [scoreReport, setScoreReport] = useState<EvalScoreReport | null>(null);
  const [exportResult, setExportResult] = useState<EvalOtlpExportResponse | null>(null);

  const basePayload = () => ({
    ...(sessionId.trim() ? { session_id: sessionId.trim() } : {}),
    ...(projectId.trim() ? { project_id: projectId.trim() } : {}),
    ...(tracePath.trim() ? { trace_path: tracePath.trim() } : {}),
    ...(traceJson.trim() ? { trace_json: traceJson.trim() } : {}),
  });

  const inspectMutation = useMutation({
    mutationFn: () => inspectEval(basePayload()),
    onSuccess: (res) => {
      setSummary(res);
      pushReceipt({ tone: 'ok', title: 'Inspected ATIF trajectory', detail: `${res.step_count} steps` });
    },
  });

  const gradeMutation = useMutation({
    mutationFn: () =>
      gradeEval({
        ...basePayload(),
        ...(suitePath.trim() ? { suite_path: suitePath.trim() } : {}),
        ...(suiteJson.trim() ? { suite_json: suiteJson.trim() } : {}),
        ...(caseId.trim() ? { case_id: caseId.trim() } : {}),
        require_completed: requireCompleted,
        ...(requiredTools.trim()
          ? {
              required_tools: requiredTools
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : {}),
      }),
    onSuccess: (res) => {
      setGradeReport(res);
      setSummary(res.summary);
      pushReceipt({
        tone: res.passed ? 'ok' : 'warn',
        title: res.passed ? 'Trajectory passed grading' : 'Trajectory failed grading',
      });
    },
  });

  const scoreMutation = useMutation({
    mutationFn: () =>
      scoreEval({
        ...(sessionId.trim() ? { session_id: sessionId.trim() } : {}),
        ...(projectId.trim() ? { project_id: projectId.trim() } : {}),
        ...(tracePath.trim() ? { paths: [tracePath.trim()] } : {}),
        ...(traceJson.trim() ? { traces: [traceJson.trim()] } : {}),
        ...(suitePath.trim() ? { suite_path: suitePath.trim() } : {}),
        ...(suiteJson.trim() ? { suite_json: suiteJson.trim() } : {}),
        ...(caseId.trim() ? { case_id: caseId.trim() } : {}),
        k: Number.parseInt(kValue, 10) || 1,
      }),
    onSuccess: (res) => {
      setScoreReport(res);
      pushReceipt({
        tone: res.gate_passed ? 'ok' : 'warn',
        title: `Scored ${res.cases_total} case(s)`,
        detail: `pass@k ${(res.mean_pass_at_k * 100).toFixed(1)}% · pass^k ${(res.mean_pass_pow_k * 100).toFixed(1)}%`,
      });
    },
  });

  const exportMutation = useMutation({
    mutationFn: () => exportEval(basePayload()),
    onSuccess: (res) => {
      setExportResult(res);
      pushReceipt({ tone: 'ok', title: 'Exported redacted OTLP JSON', detail: `${res.span_count} spans` });
    },
  });

  const handleDownloadOtlp = () => {
    if (!exportResult) return;
    const text = JSON.stringify(exportResult.otlp, null, 2);
    if (typeof window !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `atif-${exportResult.trace_id || 'export'}.otlp.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const handleCopyOtlp = async () => {
    if (!exportResult) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(JSON.stringify(exportResult.otlp, null, 2));
      pushReceipt({ tone: 'ok', title: 'Copied redacted OTLP JSON' });
    }
  };

  const activeError = inspectMutation.error || gradeMutation.error || scoreMutation.error || exportMutation.error;
  const hasTraceInput = Boolean(tracePath.trim() || traceJson.trim());

  return (
    <div className={styles.subView} data-testid="eval-inspector-panel">
      <Panel
        title="ATIF Eval Inspector, Grader, Pass@k / Pass^k Scorer & OTLP Export"
        meta="Inspect, grade, score, and export credential-redacted ATIF-v1.8 trajectories (/v1/evals/*)"
      >
        <div className={styles.list}>
          <div className={styles.formGrid}>
            <Field label="Session ID (optional scope)">
              {(control) => (
                <TextInput {...control} mono value={sessionId} onChange={(e) => setSessionId(e.target.value)} />
              )}
            </Field>
            <Field label="Project ID (optional scope)">
              {(control) => (
                <TextInput {...control} mono value={projectId} onChange={(e) => setProjectId(e.target.value)} />
              )}
            </Field>
            <Field label="Confined trace path (relative to workspace)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={tracePath}
                  placeholder="artifacts/trajectory.json"
                  onChange={(e) => setTracePath(e.target.value)}
                />
              )}
            </Field>
            <Field label="Case ID (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={caseId}
                  placeholder="case-1"
                  onChange={(e) => setCaseId(e.target.value)}
                />
              )}
            </Field>
            <Field label="Suite path (optional)">
              {(control) => (
                <TextInput {...control} mono value={suitePath} onChange={(e) => setSuitePath(e.target.value)} />
              )}
            </Field>
            <Field label="k (for pass@k / pass^k)">
              {(control) => <TextInput {...control} mono value={kValue} onChange={(e) => setKValue(e.target.value)} />}
            </Field>
            <Field label="Required tools (csv)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={requiredTools}
                  placeholder="read_file, edit_file"
                  onChange={(e) => setRequiredTools(e.target.value)}
                />
              )}
            </Field>
          </div>
          <label className={styles.checkboxLabel}>
            <input type="checkbox" checked={requireCompleted} onChange={(e) => setRequireCompleted(e.target.checked)} />
            <span>Require completed outcome when grading</span>
          </label>
          <Field label="Inline ATIF trace JSON (optional alternative to trace path)">
            {(control) => (
              <TextArea
                {...control}
                rows={4}
                value={traceJson}
                placeholder='{"schema_version":"ATIF-v1.8","session_id":"s1","steps":[]}'
                onChange={(e) => setTraceJson(e.target.value)}
              />
            )}
          </Field>
          <Field label="Inline suite JSON (optional)">
            {(control) => (
              <TextArea {...control} rows={2} value={suiteJson} onChange={(e) => setSuiteJson(e.target.value)} />
            )}
          </Field>
          <ButtonRow>
            <Button
              size="sm"
              variant="primary"
              disabled={!hasTraceInput}
              busy={inspectMutation.isPending}
              onClick={() => inspectMutation.mutate()}
            >
              Inspect Trace
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!hasTraceInput}
              busy={gradeMutation.isPending}
              onClick={() => gradeMutation.mutate()}
            >
              Grade Trajectory
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!hasTraceInput}
              busy={scoreMutation.isPending}
              onClick={() => scoreMutation.mutate()}
            >
              Score pass@k / pass^k
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!hasTraceInput}
              busy={exportMutation.isPending}
              onClick={() => exportMutation.mutate()}
            >
              Export Redacted OTLP
            </Button>
          </ButtonRow>
          {activeError ? <ErrorState title="Eval request failed" error={activeError} /> : null}
        </div>
      </Panel>

      {summary ? (
        <Panel title="Trajectory Summary" meta={`${summary.schema_version} · ${summary.model_name || 'unknown model'}`}>
          <KeyValue
            items={[
              { label: 'Outcome', value: summary.outcome },
              { label: 'Steps', value: String(summary.step_count) },
              { label: 'Tool calls', value: String(summary.tool_call_count) },
              { label: 'Tool errors', value: String(summary.tool_errors) },
              { label: 'Max repeat calls', value: String(summary.max_consecutive_repeat_calls) },
              { label: 'Prompt / completion tokens', value: `${summary.prompt_tokens} / ${summary.completion_tokens}` },
            ]}
          />
          {Array.isArray(summary.tool_sequence) && summary.tool_sequence.length > 0 ? (
            <p className={styles.rowDetail}>Tool sequence: {summary.tool_sequence.join(' -> ')}</p>
          ) : null}
        </Panel>
      ) : null}

      {gradeReport ? (
        <Panel
          title="Deterministic Grade Report"
          actions={
            <StatusBadge tone={gradeReport.passed ? 'ok' : 'err'} label={gradeReport.passed ? 'PASSED' : 'FAILED'} />
          }
        >
          {Array.isArray(gradeReport.failures) && gradeReport.failures.length > 0 ? (
            <ul className={styles.nextRunsList}>
              {gradeReport.failures.map((f, idx) => (
                <li key={idx}>{f}</li>
              ))}
            </ul>
          ) : (
            <p className={styles.rowDetail}>All policy assertions passed.</p>
          )}
        </Panel>
      ) : null}

      {scoreReport ? (
        <Panel
          title={`Score Report (${scoreReport.suite_id})`}
          actions={
            <StatusBadge
              tone={scoreReport.gate_passed ? 'ok' : 'err'}
              label={scoreReport.gate_passed ? 'GATE PASSED' : 'GATE FAILED'}
            />
          }
        >
          <KeyValue
            items={[
              { label: 'Mean pass@k', value: `${(scoreReport.mean_pass_at_k * 100).toFixed(1)}%` },
              { label: 'Mean pass^k', value: `${(scoreReport.mean_pass_pow_k * 100).toFixed(1)}%` },
              { label: 'k', value: String(scoreReport.k) },
              {
                label: 'Promotion candidates',
                value: scoreReport.promotion_candidates.join(', ') || 'None',
              },
            ]}
          />
          {Array.isArray(scoreReport.cases) && scoreReport.cases.length > 0 ? (
            <Table caption="Eval case scores">
              <thead>
                <tr>
                  <th scope="col">Case</th>
                  <th scope="col">Passes / Trials</th>
                  <th scope="col">pass@k</th>
                  <th scope="col">pass^k</th>
                </tr>
              </thead>
              <tbody>
                {scoreReport.cases.map((c) => (
                  <tr key={c.case_id}>
                    <th scope="row">
                      <Mono>{c.case_id}</Mono>
                    </th>
                    <td>
                      {c.passes}/{c.trials}
                    </td>
                    <td>{(c.pass_at_k * 100).toFixed(1)}%</td>
                    <td>{(c.pass_pow_k * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : null}
        </Panel>
      ) : null}

      {exportResult ? (
        <Panel
          title="Redacted OTLP Export"
          meta={`${exportResult.span_count} spans · trace ${exportResult.trace_id}`}
          actions={
            <ButtonRow>
              <Button size="sm" variant="secondary" onClick={() => void handleCopyOtlp()}>
                Copy JSON
              </Button>
              <Button size="sm" variant="primary" onClick={handleDownloadOtlp}>
                Download OTLP JSON
              </Button>
            </ButtonRow>
          }
        >
          <pre className={styles.codePre}>{JSON.stringify(exportResult.otlp, null, 2)}</pre>
        </Panel>
      ) : null}
    </div>
  );
}
