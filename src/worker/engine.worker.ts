/// <reference lib="webworker" />
import { serveEngine } from './host';

serveEngine(self as unknown as DedicatedWorkerGlobalScope);
