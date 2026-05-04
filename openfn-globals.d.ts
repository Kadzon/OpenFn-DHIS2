/**
 * Ambient type declarations for OpenFn adaptor globals.
 *
 * OpenFn jobs are executed inside a sandboxed runtime that injects adaptor
 * functions and the `state` reference as globals. Plain Node / VS Code's
 * default JS language service has no way to know about these, so without
 * this file every job would show `fn`, `get`, `create`, `post`, `$`, etc.
 * as undefined. Declaring them here as `any` is enough to silence the
 * squiggles without pretending we have full type information for every
 * adaptor in existence.
 *
 * If you want stronger types per adaptor, npm-install the adaptor itself
 * (e.g. `npm i -D @openfn/language-dhis2`) and import its `Operation` /
 * `State` types — but for a portfolio repo this is plenty.
 */

declare const state: any;
declare const $: any;

// language-common
declare function fn(callback: (state: any) => any | Promise<any>): any;
declare function each(path: string | any[], callback: (state: any) => any): any;
declare function dataValue(path: string): (state: any) => any;
declare function combine(...operations: any[]): any;
declare function field(key: string, value: any): [string, any];
declare function fields(...pairs: [string, any][]): Record<string, any>;
declare function alterState(callback: (state: any) => any): any;
declare function lastReferenceValue(path: string): (state: any) => any;

// language-http / common HTTP verbs (used by notify-error.js)
declare function get(path: any, params?: any, callback?: any): any;
declare function post(path: any, params?: any, callback?: any): any;
declare function put(path: any, params?: any, callback?: any): any;
declare function patch(path: any, params?: any, callback?: any): any;
declare function del(path: any, params?: any, callback?: any): any;

// language-dhis2 (Tracker / aggregate)
declare function create(resource: string, body: any, options?: any): any;
declare function update(resource: string, id: any, body: any, options?: any): any;
declare function upsert(resource: string, query: any, body: any, options?: any): any;
declare function destroy(resource: string, id: any): any;
declare function discover(httpMethod: string, endpoint: string): any;
declare function generateDhis2UID(limit?: number): any;

// Misc utilities sometimes available
declare function http(...args: any[]): any;
declare function execute(...operations: any[]): any;
