import handleAuthRequest from '../server/auth.mjs';
import { createServerlessHandler } from './_serverless-handler.js';

export default createServerlessHandler(handleAuthRequest);