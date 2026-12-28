import { ModulesContainer } from '@nestjs/core';
import { TestApp } from './app';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
export const ID = '11111111-1111-4111-8111-111111111111';

/** Every route of the running application, with `id` for each parameter. */
export function routes(t: TestApp, id = ID) {
  const list: { key: string; method: string; url: string; roles?: string[] }[] = [];
  for (const mod of t.app.get(ModulesContainer).values()) {
    for (const { metatype } of mod.controllers.values() as any) {
      if (!metatype) continue;
      const base = Reflect.getMetadata('path', metatype);
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        const handler = metatype.prototype[name];
        if (name === 'constructor' || !Reflect.hasMetadata('path', handler)) continue;
        const paths = [Reflect.getMetadata('path', handler)].flat();
        const roles =
          Reflect.getMetadata('roles', handler) ?? Reflect.getMetadata('roles', metatype);
        for (const p of paths) {
          const path = `/${base}/${p}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
          const method = METHODS[Reflect.getMetadata('method', handler)];
          list.push({
            key: `${method} ${path}`,
            method,
            url: path.replace(/:\w+/g, id),
            roles
          });
        }
      }
    }
  }
  return list;
}
