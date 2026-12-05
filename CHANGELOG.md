# Changelog

## 0.9.0

First release. It replaces `signalk-activecaptain-resources`, which showed
ActiveCaptain points as notes: disable or uninstall that plugin, or every point
appears twice.

- **ActiveCaptain points as structured waypoints.** Marinas, anchorages,
  businesses, bridges, hazards, inlets, boat ramps, ferries, dams and locks
  appear in your waypoint list, each kind with its own template. A marina shows
  its fuel, dockage, depths, VHF channel and more as proper fields you can
  search and filter by, and by default each point links to its ActiveCaptain
  page.
- **Works offshore.** Points are stored on your Signal K server. Areas you view
  in the chart plotter are fetched automatically, and you can pick 1° squares
  to pre-fetch and keep up to date before a trip.
- **Your choice of fields.** Pick, for each kind of point, which fields it
  carries.
- **Switch kinds of points on or off** for every device on the server from the
  ActiveCaptain panel in Freeboard-SK.
- **Polite fetching.** Points are fetched one at a time at a gentle rate (you
  can choose it), refreshed when ActiveCaptain shows they changed, and kept
  within a disk limit you set.
- Lengths and depths follow your Unit Preferences.

Requires Node.js 24 or later, and Freeboard-SK 3.6 or later (or another chart
plotter that understands waypoint templates) to see the structured fields.
