// TEMPORARY: an intentional render failure to verify the actual route error
// boundary locally. Only imported behind import.meta.env.DEV in App.jsx.
// Remove this file and its route after the local review is complete.
export default function DevFallbackCrash() {
  throw new Error('Intentional local fallback test: /dev/fallback-crash');
}
