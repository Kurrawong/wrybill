/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** A sqlib server's API. With VITE_SQLIB_LIBRARY, the SPARQL source can run queries through it. See runner.ts. */
  readonly VITE_SQLIB_API?: string;
  /** The sqlib library holding wrybill's queries under their names. */
  readonly VITE_SQLIB_LIBRARY?: string;
  /** The sqlib backend to run against; the library's default backend when absent. */
  readonly VITE_SQLIB_BACKEND?: string;
}
