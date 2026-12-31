import type { StateProducer } from '../../config/state-producer.ts';

/** Sends to all apps of the project. */
export interface Messages extends StateProducer<'gunesis'> {}
