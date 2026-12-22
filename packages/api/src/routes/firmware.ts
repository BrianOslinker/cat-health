import type { Readable } from 'node:stream';

import {
  type FastifyPluginAsyncTypebox,
  type Static,
  Type,
} from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';

import { openFirmwareDownload } from '../services/firmware/deviceFirmware.ts';
import { Http404NotFoundSchema } from './httpErrorSchemas.ts';

const NOT_FOUND: Static<typeof Http404NotFoundSchema> = {
  statusCode: 404,
  error: 'Not Found',
  message: 'Not Found',
};

/**
 * Where a box collects its update. Open to the home network, as the box has no
 * way to sign in: the code from its notice is all that protects the file.
 */
const firmwareRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  const notFound = (reply: FastifyReply) =>
    reply.code(404).header('Cache-Control', 'no-store').send(NOT_FOUND);

  // Fastify's own answer would log the address, and the code with it.
  fastify.setNotFoundHandler((_request, reply) => notFound(reply));

  fastify.get(
    // A wildcard, as a named part has a length limit with an answer of its own.
    '/*',
    {
      exposeHeadRoute: false,
      schema: {
        params: Type.Object({ '*': Type.String() }),
        response: {
          '200': Type.Unsafe<Readable>({}),
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const file = await openFirmwareDownload(
        fastify.db,
        request.params['*'],
        request.log,
      );
      if (!file) return notFound(reply);
      // The box needs the length up front and refuses a chunked answer.
      return reply
        .header('Content-Length', file.size)
        .header('Cache-Control', 'no-store')
        .type('application/octet-stream')
        .send(file.content);
    },
  );
};

export default firmwareRoutes;
