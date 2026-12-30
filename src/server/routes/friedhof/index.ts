import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { statutesRoutes } from './statutes.ts';
import { cemeteriesRoutes } from './cemeteries.ts';
import { gravesRoutes } from './graves.ts';
import { graveFilesRoutes } from './graveFiles.ts';
import { burialsRoutes } from './burials.ts';
import { registersRoutes } from './registers.ts';
import { rightsRoutes } from './rights.ts';
import { deadlinesRoutes } from './deadlines.ts';
import { stepsRoutes } from './steps.ts';
import { tariffsRoutes } from './tariffs.ts';
import { noticesRoutes } from './notices.ts';
import { templatesRoutes } from './templates.ts';
import { importsRoutes } from './imports.ts';
import { markersRoutes } from './markers.ts';
import { settingsRoutes } from './settings.ts';

/** Every route of the cemetery register; app.ts mounts it once. */
export const friedhofRoutes: FastifyPluginAsyncZod = async (app) => {
  for (const routes of [settingsRoutes, statutesRoutes, cemeteriesRoutes, gravesRoutes, graveFilesRoutes, burialsRoutes, registersRoutes, rightsRoutes, deadlinesRoutes, stepsRoutes, tariffsRoutes, noticesRoutes, templatesRoutes, importsRoutes, markersRoutes]) await app.register(routes);
};
