/**
 * For tests that start a Chrome of their own (`@kos/browser/testing`):
 * stopping it with every process it started, and deleting its profile, as
 * every Chrome test does. Not part of the package's own entry, and nothing
 * KOS runs imports it.
 */
export { removeTree, stopChromeGroup } from "@kos/shared/testing";
