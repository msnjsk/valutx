import { configure } from '@testing-library/react';

// jsdom has its own Uint8Array, and a strict library refuses arrays of the other kind.
const encode = TextEncoder.prototype.encode;
TextEncoder.prototype.encode = function (text) {
  return new Uint8Array(encode.call(this, text));
};

configure({ asyncUtilTimeout: 12_000 });
