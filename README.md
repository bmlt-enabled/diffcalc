# diffcalc

### To run

```shell
npm start
```

### Tests

```shell
npm test
```

### Distance traveled (optional)

Attendees can say where they traveled from, and diffcalc shows the
straight-line distance to the event venue, per person and for the whole
room. Places are geocoded server-side through the
[BMLT Geo API](https://github.com/bmlt-enabled/geo-api).

The feature is on only when both of these are set (on Render they are
listed in `render.yaml` with `sync: false`, so set them in the dashboard):

| Variable | Meaning |
|---|---|
| `GEO_API_URL` | Base URL of the Geo API deployment |
| `GEO_API_KEY` | Bearer key issued to diffcalc (optionally IP-restricted in the Geo API dashboard) |

If either is unset, the venue field, the "traveled from" field and every
distance figure are hidden and the app behaves as before. The key is only
ever sent from the server to the Geo API; it never reaches the browser.

Once it is on, set a **Venue location** on the event's configure page.
The "Where did you travel from?" field appears on the event form after the
venue has been found.

### How to export keys and then restore
_Export_
```shell
redis-cli dump nynl22:dates | perl -pe 'chomp if eof' > mykey.dump
```

_Import_
```shell
redis-cli -x restore nynl22:dates 0 < ~/Desktop/mykey.dump
```
