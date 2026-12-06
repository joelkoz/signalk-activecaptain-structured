# ActiveCaptain - Structured Waypoints

Adds Garmin ActiveCaptain Points of Interest (POIs) to your Signal K chart plotter as *searchable*, navigable **structured waypoints**. Choose from marinas, anchorages, bridges, hazards, locks and more. Each kind of POI has its own waypoint template, so a marina shows its fuel, dockage, depth and VHF channel as proper fields that you can search and filter by.

- Points are **stored on your server**, so they are available offshore.
- Areas you look at in the chart plotter are fetched automatically. Pick extra
  areas to **pre-fetch** before a trip.
- Choose, per kind of point, **which fields** it shows (e.g. a rating for marinas, but
  not for bridges).
- Turn whole kinds of points **on or off** for every device on the server.

This plugin replaces previous ActiveCaptain plugins such as `signalk-activecaptain-resources`, which show the same points as **notes**. Remove or disable it, or every point appears twice.

Structured waypoints and their templates follow the Signal K *Structured
Resources* proposal,
[SignalK/signalk-server#3407](https://github.com/SignalK/signalk-server/issues/3407).

## Requirements

- Signal K server 2.31 or later recommended (so users with read/write access,
  not just admins, can change the settings). Node.js 24 or later.
- [Freeboard-SK](https://github.com/SignalK/freeboard-sk) 3.6 or later, or
  another chart plotter that understands waypoint templates, to see the
  structured fields. Older chart plotters do not show them.
- An internet connection to fetch points. Stored points work without one.

## Installing

Install **ActiveCaptain - Structured Waypoints** from the App Store in the
Signal K admin UI, then restart the server.

## Using it

The plugin is enabled when you install it. Configure it using the included web app or directly from the included Freeboard-SK panel.

**In Freeboard-SK**, press the **ActiveCaptain** button on the chart toolbar:

![The ActiveCaptain panel in Freeboard-SK, with marinas, anchorages and bridges switched on](https://raw.githubusercontent.com/joelkoz/signalk-activecaptain-structured/main/docs/screenshots/1_activecaptain.jpg)

- see whether the plugin is online and how much is still being fetched;
- switch each kind of point on or off (for every device on this server);
- open **Configuration…** to pick pre-fetch areas and the fields each kind
  of point shows.

Your waypoint list shows the points with the rest of your waypoints. Show or
hide them there as usual.

**The ActiveCaptain web app** (Webapps → ActiveCaptain - Structured Waypoints, or
from the panel) has two tabs:

![Pre-fetch areas: selected 1° squares over South Florida, each a numbered block](https://raw.githubusercontent.com/joelkoz/signalk-activecaptain-structured/main/docs/screenshots/2_activecaptain.jpg)

- **Pre-fetch areas**: a 1° grid over a map. Click squares (or tick *Drag to
  select* and drag across them) to fetch them in full and keep them up to date.
  Each selected square is a numbered block (Block 01, 02, …, in the order you
  picked them), and it fills green from the bottom as its points are fetched.
  You can also set how fast points are fetched, when they are refreshed, and
  how much disk the store may use.

![Fields to include for the Marina template, grouped into sections with their own switches](https://raw.githubusercontent.com/joelkoz/signalk-activecaptain-structured/main/docs/screenshots/3_activecaptain.jpg)

- **Fields to include**: pick a template (Marina, Anchorage, …) and tick the
  fields its points should carry. Changes in a section take effect when you
  press that section's **Save**; **Cancel** undoes them and **Reset to
  defaults** brings back the shipped choice. Reload Freeboard to see a change.

## Good to know

- Points are fetched politely, one at a time and 0.5 s apart by default (1 s or
  0.25 s can be chosen in the web app), so a newly viewed area fills in within
  a minute or so.
- A point is shown only once all of its details are fetched.
- Points are refreshed when ActiveCaptain shows they changed, and after 90 days
  at the latest.
- Lengths and depths follow your Unit Preferences.
- Whenever Freeboard-SK loads or refreshes its waypoints, the Signal K server
  log shows a line like this:
  `[signalk-activecaptain-structured: declined a waypoint list with no map area.
  This is normal (map apps such as Freeboard-SK ask this when they load or
  refresh waypoints); nothing is wrong.]`
  It is expected: the plugin only answers for an area of the map, which is how
  Freeboard-SK then asks for its points.
- ActiveCaptain's community API has no published terms for third-party apps,
  and Garmin can change or block it. Stored points stay available if that
  happens.

## Data

Point data comes from the Garmin ActiveCaptain community. Reviews and photos
stay on ActiveCaptain: each point links to its ActiveCaptain page.

## License

MIT
