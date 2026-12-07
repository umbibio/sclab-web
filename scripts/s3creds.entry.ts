// Entry for scripts/test-s3-creds.mjs and scripts/smoke-s3-save.mjs: the credentialed-S3 storage modules (and the
// connection store), bundled for node by Vite.
export * as auth from '../src/lib/storage/s3auth';
export * as up from '../src/lib/storage/s3upload';
export * as s3 from '../src/lib/storage/s3';
export * as conn from '../src/lib/storage/s3conn';
export * as memfs from '../src/lib/storage/memfs';
