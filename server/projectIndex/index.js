export { ensureProjectIndex, readGitHead, walkCodeFiles } from './scanner.js'
export {
  searchRelevantPaths,
  getIndexStatus,
  listScanLogs,
} from './query.js'
export { getIndexesDir, dbPathForProject } from './paths.js'
export { openDatabase } from './db.js'
