# Dropdown caching

`src/utils/dropdownCache.js` shares short-lived read responses and pending requests
between the default Axios client and `helpers/client.js`. The allowlist covers
authorized NVR/camera lists, department lookups, employee locations, and shift
pickers. Paginated `/shifts` reads opt in explicitly; the management table does
not. The department management table also bypasses caching.

## Resource limits

- Responses expire after 60 seconds; expiry is checked on access.
- At most 64 completed entries, with a 2 MiB accounted UTF-16 string budget for
  response data, keys and headers. JavaScript object overhead is additional and
  bounded by the entry count; this is not a limit on total browser heap.
- Individual entries above 128 KiB are not stored.
- At most 32 requests are tracked for deduplication. Further requests proceed
  normally with the same invalidation safeguards.
- LRU eviction and lazy expiry need no polling, cleanup timer, storage writes,
  hashing worker or new dependency. Returned JSON is parsed separately for each
  caller to prevent shared mutable response objects.

## Freshness and isolation

Successful CRUD invalidates dependent dropdown domains before the response reaches
the caller. API failures, including HTTP 200 application errors, do not invalidate.
Known dropdown-loading effects use `useMetadataEffect` to refresh their options;
form values and selected IDs are not reset by the cache. Paginated shift options
reload from the first page while retaining the existing selection behavior.
In-flight data from before an invalidation cannot repopulate the new generation;
it is re-read, with a bounded retry count. A response from an old login is rejected.

Keys include backend URL/version, method, normalized query parameters, body,
response type and login scope. Logout/account transitions clear the cache; changed
permissions also invalidate it. Cancelable requests, explicit timeouts, binary
responses and `dropdownCache: false` requests retain normal network behavior.

Only invalidation domain names cross tabs through BroadcastChannel; tokens and
response data are neither persisted nor broadcast. Same-browser mutations notify
other tabs. Returning to a visible tab (throttled to 15 seconds), socket reconnects,
and assistant settings changes invalidate metadata. There is no new backend
socket event for every other user's CRUD: changes from another browser or an
external import are picked up on the next expired read, focus refresh or reconnect.
TTL expires the request cache; it does not periodically refresh an idle mounted UI.

To bypass caching for an explicit refresh:

```js
axios.post(url, body, { dropdownCache: false, headers });
```

Run transport, invalidation, isolation and resource-limit tests without new test
dependencies using `node --test tests/dropdownCache.test.mjs` from `client_v2`.
The synthetic churn test exercises 2,000 distinct keys; real browser CPU/heap and
end-to-end CRUD interaction performance still need deployment profiling.
