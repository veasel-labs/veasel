import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import type {
  CompanyBlueprint,
  CompanyBlueprintImportResult,
  CompanyBlueprintTemplateResponse,
  CompanyBlueprintTemplatesResponse,
  PeopleOrgChartResponse,
} from '../../lib/api/contracts';

async function peopleJson<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const base = await resolveVeaselBackendUrl();
  if (!base) throw new Error('Veasel backend is not connected.');
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetcher(`${base.replace(/\/$/, '')}${path}`, {
    credentials: init.credentials ?? 'same-origin',
    ...init,
    headers,
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const detail = body && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(detail);
  }
  return (body ?? {}) as T;
}

export function fetchPeopleOrgChart(
  params: { workspace: string; org_id?: string; department?: string; person_id?: string },
  fetcher: typeof fetch = fetch,
): Promise<PeopleOrgChartResponse> {
  const query = new URLSearchParams({ workspace: params.workspace });
  if (params.org_id) query.set('org_id', params.org_id);
  if (params.department) query.set('department', params.department);
  if (params.person_id) query.set('person_id', params.person_id);
  return peopleJson<PeopleOrgChartResponse>(`/api/v1/people/org-chart?${query.toString()}`, {}, fetcher);
}

export function fetchCompanyBlueprintTemplates(
  fetcher: typeof fetch = fetch,
): Promise<CompanyBlueprintTemplatesResponse | CompanyBlueprintTemplateResponse> {
  return peopleJson<CompanyBlueprintTemplatesResponse | CompanyBlueprintTemplateResponse>(
    '/api/v1/company/blueprint/templates',
    {},
    fetcher,
  );
}

export function exportCompanyBlueprint(
  params: { workspace?: string; org_id?: string; name?: string; slug?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<CompanyBlueprint> {
  const query = new URLSearchParams();
  if (params.workspace) query.set('workspace', params.workspace);
  if (params.org_id) query.set('org_id', params.org_id);
  if (params.name) query.set('name', params.name);
  if (params.slug) query.set('slug', params.slug);
  const qs = query.toString();
  return peopleJson<CompanyBlueprint>(`/api/v1/company/blueprint/export${qs ? `?${qs}` : ''}`, {}, fetcher);
}

export function importCompanyBlueprint(
  input: {
    workspace?: string;
    org_id?: string;
    template_id?: string;
    blueprint?: CompanyBlueprint;
    dry_run?: boolean;
    allow_permission_modes?: boolean;
  },
  fetcher: typeof fetch = fetch,
): Promise<CompanyBlueprintImportResult> {
  return peopleJson<CompanyBlueprintImportResult>(
    '/api/v1/company/blueprint/import',
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}
