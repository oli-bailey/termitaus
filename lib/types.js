// @ts-check

/**
 * A task. Statuses follow "A task's life": planned, building, merged, deleted.
 * @typedef {{
 *   slug: string,
 *   title: string,
 *   prompt: string,
 *   status: 'planned' | 'building' | 'merged' | 'deleted',
 *   label: ?string,
 *   port: ?number,
 *   branch: ?string,
 *   folder: ?string,
 *   sessionId: ?string,
 *   createdAt: string,
 *   startedAt: ?string,
 *   mergedAt: ?string,
 *   deletedAt: ?string
 * }} Task
 */

/**
 * The repo config from termitaus.json at the root of the repo being worked on.
 * Every key is optional.
 * @typedef {{
 *   main?: string,
 *   copy?: string[],
 *   setup?: string[],
 *   app?: string,
 *   check?: string,
 *   allowedTools?: string[],
 *   firstPort?: number
 * }} RepoConfig
 */

export {};
