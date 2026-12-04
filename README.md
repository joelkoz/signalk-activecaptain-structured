# ActiveCaptain - Structured Waypoints

Garmin ActiveCaptain marinas, anchorages, bridges, hazards, locks and more, as
**structured waypoints** on your Signal K chart plotter. Each kind of point has
its own template, so a marina shows its fuel, dockage, depth and VHF channel as
proper fields in your units, rather than a block of text.

- Points are **stored on your server**, so they are still there offshore.
- Areas you look at in the chart plotter are fetched automatically. Pick extra
  areas to **pre-fetch** before a trip.
- Choose, per kind of point, **which fields** it shows (rating for marinas but
  not for bridges, say).
- Turn whole kinds of points **on or off** for every device on the server.

It replaces `signalk-activecaptain-resources`, which showed the same points as
notes. Remove or disable that plugin, or every point appears twice.

## Requirements

- Signal K server 2.31 or later recommended (so users with read/write access,
  not just admins, can change the settings). Node.js 24 or later.
- [Freeboard-SK](https://github.com/SignalK/freeboard-sk) with structured
  waypoint templates and area loading of large waypoint sources (the 3.6
  series). Older chart plotters that only show notes will not show these
  points.
- An internet connection to fetch points. Stored points work without one.

## Using it

The plugin is enabled when you install it; there is nothing to configure in the
server's Plugin Config.

**In Freeboard-SK**, press the **ActiveCaptain** button on the chart toolbar:

![The ActiveCaptain panel in Freeboard-SK, with marinas, anchorages and bridges switched on](./docs/screenshots/1_activecaptain.jpg)

- see whether the plugin is online and how much is still being fetched;
- switch each kind of point on or off (for every device on this server);
- open **Configuration…** to pick pre-fetch areas and the fields each kind
  of point shows.

Your waypoint list shows the points with the rest of your waypoints. Show or
hide them there as usual.

**The ActiveCaptain web app** (Webapps → ActiveCaptain - Structured Waypoints, or
from the panel) has two tabs:

![Pre-fetch areas: selected 1° squares over South Florida, each a numbered block](./docs/screenshots/2_activecaptain.jpg)

- **Pre-fetch areas**: a 1° grid over a map. Click squares (or tick *Drag to
  select* and drag across them) to fetch them in full and keep them up to date.
  Each selected square is a numbered block (Block 01, 02, …, in the order you
  picked them), and it fills green from the bottom as its points are fetched.
  You can also set how fast points are fetched, when they are refreshed, and
  how much disk the store may use.

![Fields to include for the Marina template, grouped into sections with their own switches](./docs/screenshots/3_activecaptain.jpg)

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
- ActiveCaptain's community API has no published terms for third-party apps,
  and Garmin can change or block it. Stored points stay available if that
  happens.

## Data

Point data comes from the Garmin ActiveCaptain community. Reviews and photos
stay on ActiveCaptain: each point links to its ActiveCaptain page.

## License

MIT
