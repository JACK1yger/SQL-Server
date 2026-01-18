// src/lib/instanceId.js
import { randomUUID } from 'node:crypto';

export const INSTANCE_ID = randomUUID();   // новый при каждом старте процесса
export const STARTED_AT = Date.now();
