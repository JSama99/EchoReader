/** Normalised view of an OPDS catalog (1.2 Atom or 2.0 JSON). */

export type AcquisitionFormat = 'cbz' | 'pdf' | 'epub' | 'cbr' | 'other';

export type Acquisition = { href: string; type: string; format: AcquisitionFormat };

export type FeedEntry = {
  id: string;
  title: string;
  summary?: string;
  authors: string[];
  /** A sub-catalog to open. Present for navigation entries. */
  navigate?: string;
  /** Files the reader can download. Present for publications. */
  acquisitions: Acquisition[];
  cover?: string;
  thumbnail?: string;
  /** Page count when the server declares it (OPDS page streaming). */
  pageCount?: number;
  updated?: string;
};

export type Feed = {
  title: string;
  entries: FeedEntry[];
  /** Next page of this listing. */
  next?: string;
};

export const MAX_FEED_BYTES = 4 * 1024 * 1024;
export const MAX_ENTRIES = 500;

export type OpdsErrorCode = 'blocked' | 'unreachable' | 'unauthorized' | 'not-found' | 'server' | 'not-opds' | 'too-large' | 'cancelled';

export class OpdsError extends Error {
  constructor(
    readonly code: OpdsErrorCode,
    detail = '',
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export const OPDS_ERROR_TEXT: Record<OpdsErrorCode, string> = {
  blocked: 'That address isn’t allowed. Servers off your local network need https://.',
  unreachable: 'Couldn’t reach the server. Check the address, that the server is running, and that you’re on the same network.',
  unauthorized: 'The server refused the username or password.',
  'not-found': 'The server doesn’t have that page. Check the address, including the OPDS path.',
  server: 'The server had a problem. Try again in a moment.',
  'not-opds': 'That address answered, but it isn’t an OPDS catalog.',
  'too-large': 'That file is bigger than EchoReader will import.',
  cancelled: 'Cancelled.',
};
