// Entry for scripts/smoke-node.mjs's folder round trip: the helpers the worker uses for a stored copy in a folder on this
// computer (storage/memfs.ts, storage/folderCopies.ts), bundled for node.
export { blobToMemfs, memfsSource } from '../src/lib/storage/memfs';
export { blobSource, folderCopyFile, listFolderCopies, writeFolderCopy } from '../src/lib/storage/folderCopies';
