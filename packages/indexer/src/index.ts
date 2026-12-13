// Public surface of @skillcdn/indexer. Other workspaces import from this entry point only.

export {
  type BuildIndexOptions,
  buildSnapshotIndex,
  INDEX_VERSION,
  MIN_SERVABLE_INDEX_VERSION,
  type UnservedReason,
} from "./build-index.js";
export {
  type CheckNote,
  type CheckOptions,
  type CheckWarning,
  checkDirectory,
  type DirectoryReview,
  NO_PACK,
  type PackReferenceAsked,
  type PackReferenceVerdict,
  reviewDirectory,
  WHAT_MAKES_A_PACK,
} from "./check.js";
export { gitBlobHash, sha256Hex } from "./git-hash.js";
export {
  INDEX_LIMIT_DEFAULTS,
  INDEX_LIMIT_VARIABLES,
  type IndexLimitProblem,
  type IndexLimitVariable,
  readIndexLimits,
} from "./limits.js";
export {
  bytesOf,
  type LocalFile,
  openWorkingTreeFile,
  type ReadDirectory,
  type ReadDirectoryOptions,
  readDirectory,
  readWorkingTree,
  WORKING_TREE_COMMIT,
  type WorkingTreeFile,
} from "./read-directory.js";
export {
  listPackedFiles,
  type PackedFile,
  packFiles,
  packTar,
  TAR_NAMED_FAILURES,
  TAR_NAMED_LEFT_OUT,
  type TarFailure,
  type TarFailureCode,
  type TarFile,
  TarFileChangedError,
  type TarLimits,
  type TarRefusal,
  type UnpackedFile,
  type UnpackedTar,
  type UnpackTarOptions,
  unpackTar,
} from "./tar.js";
