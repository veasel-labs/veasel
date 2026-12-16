/**
 * Type-level bridge from the generated OpenAPI contract (api-schema.d.ts,
 * `pnpm gen:api`) to the client. Nothing here exists at runtime.
 *
 * Veasel routes use `PathWith<M>` so regenerating the schema after a route is
 * removed or renamed breaks the build at the call site.
 */
import type { paths } from '../api-schema';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Route templates that declare `method` in the OpenAPI contract. */
export type PathWith<M extends HttpMethod> = {
  [P in keyof paths]: [NonNullable<paths[P][M]>] extends [never] ? never : P;
}[keyof paths];

export type OperationOf<P extends keyof paths, M extends HttpMethod> = NonNullable<paths[P][M]>;

type Json200<Op> = Op extends { responses: { 200: { content: { 'application/json': infer R } } } } ? R : never;

/** Documented 200 JSON body, else `Fallback` (the server contract we mirror by hand). */
export type ResponseOf<Op, Fallback> = [Json200<Op>] extends [never] ? Fallback : Json200<Op>;

export type BodyOf<Op> = Op extends { requestBody?: { content: { 'application/json': infer B } } } ? B : never;

type SubTemplate = Extract<keyof paths, `/api/v1/${string}/{sub}`>;

/** Command families exposed as `/api/v1/<family>/{sub}` when present in OpenAPI, else open legacy family name. */
export type SubFamily = [SubTemplate] extends [never]
  ? 'workspace' | 'project' | 'skills' | 'plugin' | 'mcp' | 'loops' | 'swarms'
  : SubTemplate extends `/api/v1/${infer F}/{sub}`
    ? F
    : never;

type SubPath<F extends SubFamily> = Extract<SubTemplate, `/api/v1/${F}/{sub}`>;

export type SubOperation<F extends SubFamily> = [SubPath<F>] extends [never] ? never : OperationOf<SubPath<F>, 'post'>;

export type SubCommand<F extends SubFamily> = [SubOperation<F>] extends [never]
  ? string
  : SubOperation<F> extends { parameters: { path: { sub: infer S } } }
    ? S
    : string;

export type SubBody<F extends SubFamily> = [SubOperation<F>] extends [never]
  ? Record<string, unknown>
  : BodyOf<SubOperation<F>>;
