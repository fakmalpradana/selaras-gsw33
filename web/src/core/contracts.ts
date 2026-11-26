// Runtime validation of data assets against contracts/schemas (frozen after T00).
import Ajv2020 from 'ajv/dist/2020';
import grid from '../../../contracts/schemas/grid.schema.json';
import tide from '../../../contracts/schemas/tide.schema.json';
import slr from '../../../contracts/schemas/slr.schema.json';
import structures from '../../../contracts/schemas/structures.schema.json';
import datasets from '../../../contracts/schemas/datasets.schema.json';
import population from '../../../contracts/schemas/population.schema.json';
import buildings_index from '../../../contracts/schemas/buildings_index.schema.json';
import methods from '../../../contracts/schemas/methods.schema.json';

const ajv = new Ajv2020({ allErrors: true, validateFormats: false });
const validators = { grid, tide, slr, structures, datasets, population, buildings_index, methods };
export type SchemaName = keyof typeof validators;
const compiled = Object.fromEntries(Object.entries(validators).map(([k, s]) => [k, ajv.compile(s)])) as Record<
  SchemaName, ReturnType<typeof ajv.compile>
>;

export function validate(name: SchemaName, obj: unknown): string[] {
  const v = compiled[name];
  return v(obj) ? [] : (v.errors ?? []).map((e) => `${e.instancePath || '<root>'}: ${e.message}`);
}

export async function loadJson<T>(url: string, schema: SchemaName): Promise<T> {
  const obj = await (await fetch(url)).json();
  const errs = validate(schema, obj);
  if (errs.length) throw new Error(`${url} violates ${schema} contract:\n${errs.join('\n')}`);
  return obj as T;
}
