# diffcalc

### To run

```shell
npm start
```

### Tests

```shell
npm test
```

### Organiser login

| Variable | Meaning |
|---|---|
| `CONFIGURE_PASSWORD` | Password for every event's configure page. Use a long random one. If it is unset, nobody can log in. |
| `COOKIE_SECRET` | Long random key that signs the login cookie. If it is unset, a new key is made at each start and organisers have to log in again. |

Ten wrong passwords from one address block logins from it for 15 minutes.
Addresses come from Cloudflare's `CF-Connecting-IP` header, or from the
connection when it is missing. Behind another proxy, make sure visitors can't
set that header.

HTML is allowed in an event's message, but scripts in it don't run.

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
The "Where did you travel from?" fields (City, State / Province and
Country) appear on the event form after the venue has been found. Country
is a dropdown with the venue's country already selected, and visitors from
elsewhere can pick theirs (the list is in `middleware/countries.js`).

State / Province is a dropdown for the United States and Canada (the lists
are in `middleware/states.js`), with the venue's state or province already
selected, and free text for every other country. It follows the chosen
country; without JavaScript, an extra text field takes the state or province
of visitors from another country. For a country with a list, the server
accepts only what is on it, by postal abbreviation or full name, and treats
anything else as blank.

The three are geocoded and stored together as one "City, State, Country"
place, with the abbreviation for listed states ("Paramus, NJ, United States").

The **Total time** page then also shows a map: one dot per place people
traveled from (with a number when several share it) and a pin for the
venue. Pointing at a dot, tapping it or reaching it with the Tab key shows
its city, state / province and country, and how many people share it:
"Toronto, ON, Canada · 3 people". That label is built from the geocoder's
city, state and country only, never from what the visitor typed, so no
street or postal code can appear. The page never shows people's names or
dates. The map is drawn on the server from
an outline bundled in `middleware/map-data.json`, so it works on venue
Wi-Fi without any map service. The outline is
[Natural Earth](https://www.naturalearthdata.com/) data (public domain);
`node scripts/build-map-data.js` rebuilds it.

### Clean date

The attendee form starts on today and offers no later date, in the
visitor's own time zone, so it never needs updating for a new year. The
browser sends its local date along; the server uses it as "today" when it is
within one day of the server's date (which covers every time zone) and its
own date otherwise. The local date is never stored.

### Attendee form fields

The configure page sets, per event, whether the attendee form shows the
**Email field** and the **Location field** ("Where did you travel from?"),
and whether each one is required:

- **Off (hidden)**: the field isn't shown and nothing is saved for it.
- **Optional** (the default, and how existing events behave). For the
  location, a city needs its state or province (a bare town name can
  geocode to the wrong state); leaving City blank skips the location, even
  though State / Province and Country are pre-selected.
- **Required**: the form can't be sent without it. For the location that
  means City, State / Province and Country.

The Location field setting needs the distance feature above and a venue.
A required location that the Geo API can't find is still saved without a
distance, so nobody is turned away. Turning a field off doesn't delete what
earlier attendees entered, and editing a record keeps it.

### How to export keys and then restore
_Export_
```shell
redis-cli dump nynl22:dates | perl -pe 'chomp if eof' > mykey.dump
```

_Import_
```shell
redis-cli -x restore nynl22:dates 0 < ~/Desktop/mykey.dump
```
