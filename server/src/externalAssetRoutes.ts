/**
 * The import route (standalone): `POST /api/external-assets/import`, an
 * imported asset's files sent from the office's own device (a phone, a remote
 * browser), with their relative paths. The body's framing is in
 * core/src/constants.ts (EXTERNAL_ASSET_IMPORT_API_PATH).
 *
 * It writes onto this machine, so it sits behind the same gate as the file
 * sent to a terminal (wsAuth.standaloneRequestRefusal: the server token under
 * an allowed Host, same-origin), checked before a byte of the body is read; a
 * read-only office has no token and is refused. Receiving is
 * externalAssetImport.ts; what is kept is ExternalAssets.importAsset.
 *
 * Answers: 200 `{ id, name }` kept (the list and the art then reach every
 * office as after any change); 409 `{ collision: name }` an earlier import
 * goes by that name (sent again with `&replace=1` once the user confirmed);
 * 400 / 413 / 422 `{ error: reason }` refused, nothing kept.
 */

import type { FastifyInstance } from 'fastify';
import { Readable } from 'stream';

import {
  EXTERNAL_ASSET_IMPORT_API_PATH,
  EXTERNAL_ASSET_IMPORT_MAX_BYTES,
} from '../../core/src/constants.js';
import { EXTERNAL_ASSET_IMPORT_MAX_LIST_BYTES } from './constants.js';
import { type ImportRefusalKind, receiveImport } from './externalAssetImport.js';
import type { ExternalAssets } from './externalAssets.js';
import { standaloneRequestRefusal } from './wsAuth.js';

/** The status each kind of refused import is answered with. */
const REFUSAL_STATUS: Record<ImportRefusalKind, 400 | 413 | 422> = {
  malformed: 400,
  tooLarge: 413,
  notAnAsset: 422,
};

export interface ExternalAssetRoutesOptions {
  token: string;
  /** Host names a privileged request may arrive under (wsAuth.privilegedHostnames). */
  allowedHostnames: ReadonlySet<string>;
  externalAssets: ExternalAssets;
}

export function registerExternalAssetRoutes(
  app: FastifyInstance,
  options: ExternalAssetRoutesOptions,
): void {
  // Its own scope: the raw-stream body parser must not reach other routes.
  void app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
      done(null, payload);
    });

    scope.post<{ Querystring: { replace?: string }; Body: unknown }>(
      EXTERNAL_ASSET_IMPORT_API_PATH,
      {
        // Before the body is read: a refused import takes in none of it.
        onRequest: async (request, reply) => {
          const refusal = standaloneRequestRefusal(
            { url: request.url, host: request.headers.host, origin: request.headers.origin },
            options.token,
            options.allowedHostnames,
          );
          if (refusal) return reply.code(refusal.status).send({ error: refusal.error });
          const declared = Number(request.headers['content-length'] ?? 0);
          if (
            declared >
            EXTERNAL_ASSET_IMPORT_MAX_BYTES + EXTERNAL_ASSET_IMPORT_MAX_LIST_BYTES + 1
          ) {
            return reply
              .code(413)
              .header('connection', 'close')
              .send({ error: 'Too large to import' });
          }
        },
      },
      async (request, reply) => {
        const body = request.body;
        if (!(body instanceof Readable)) {
          return reply.code(415).send({ error: 'An import is sent as application/octet-stream' });
        }
        try {
          const outcome = await options.externalAssets.importAsset(
            (staging) => receiveImport(body, staging),
            { replace: request.query.replace === '1' },
          );
          if ('imported' in outcome) return await reply.send(outcome.imported);
          // The rest of a refused body may be unread: this connection ends here.
          void reply.header('connection', 'close');
          if ('collision' in outcome) {
            return await reply.code(409).send({ collision: outcome.collision });
          }
          return await reply
            .code(REFUSAL_STATUS[outcome.refused.kind])
            .send({ error: outcome.refused.reason });
        } catch (err) {
          console.error('[Pixel Agents] Importing an external asset failed:', err);
          return reply
            .code(500)
            .header('connection', 'close')
            .send({ error: "The office couldn't keep it" });
        }
      },
    );
  });
}
