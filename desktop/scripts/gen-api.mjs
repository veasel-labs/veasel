import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..');
const openapiYamlPath = path.resolve(repoRoot, 'docs', 'openapi.yaml');
const openapiJsonPath = path.resolve(repoRoot, 'docs', 'openapi.json');
const outPath = path.resolve(appDir, 'src', 'lib', 'api-schema.d.ts');

function loadOpenApiInput() {
  if (fs.existsSync(openapiJsonPath)) {
    const doc = JSON.parse(fs.readFileSync(openapiJsonPath, 'utf8'));
    return addDesktopProxyAliases(doc);
  }
  const yamlSource = fs.readFileSync(openapiYamlPath, 'utf8');
  try {
    const jsonText = execFileSync(
      'python3',
      ['-c', 'import json, sys, yaml; print(json.dumps(yaml.safe_load(sys.stdin)))'],
      { input: yamlSource, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    const doc = JSON.parse(jsonText);
    return addDesktopProxyAliases(doc);
  } catch {
    return pathToFileURL(openapiYamlPath);
  }
}

function addDesktopProxyAliases(doc) {
  if (!doc || typeof doc !== 'object' || !doc.paths || typeof doc.paths !== 'object') {
    return doc;
  }
  const paths = { ...doc.paths };
  for (const [routePath, spec] of Object.entries(doc.paths)) {
    if (routePath.startsWith('/v1/')) {
      const alias = `/api${routePath}`;
      if (!paths[alias]) {
        paths[alias] = spec;
      }
    }
  }
  return { ...doc, paths };
}

const ast = await openapiTS(loadOpenApiInput());
const header = `/**
 * Generated from docs/openapi.yaml — do not hand-edit.
 * Regenerate with: pnpm gen:api
 */
`;
fs.writeFileSync(outPath, header + astToString(ast));
console.log(`wrote ${path.relative(appDir, outPath)}`);
