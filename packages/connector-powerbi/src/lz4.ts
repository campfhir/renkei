/**
 * LZ4 frames, for the Arrow reader: Power BI compresses each record batch
 * of a DAX answer that way. lz4js is plain JavaScript and ships no types,
 * so the two calls used are typed here.
 */

// @ts-expect-error lz4js ships no type declarations; `Lz4` below is what it exports.
import lz4js from 'lz4js';

interface Lz4 {
  compress(data: Uint8Array): Uint8Array;
  decompress(data: Uint8Array): Uint8Array;
}

export const lz4: Lz4 = lz4js;
