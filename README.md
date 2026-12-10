# soksak-plugin-agents-clubhouse

[한국어](README.ko.md)

A soksak plugin that holds one conversation room for several coding agents of a project.

A room is assigned one group of the agents plugin, and its members are the members of that group, each started in an owned terminal session that the agents service opens and owns (`agents.session.start`). A message of the composer goes to the members that it mentions with `@name` or `@all` and then to the leader of the group, and a message without a mention goes to the leader alone. Each member replies in its session, which the room reads through the agents plugin; `message.send` answers once the message is delivered, and the conversation status holds the replies. The room shows the conversation and keeps the group, the mode and the conversation of its tab across a restart ([room](docs/spec/room.md)).

## Development

```
make install
make test && make check && make build
```

`make pack OUT=<folder>` writes the release with `plugin.json`, `ui/room.json`, `ui/service.html`, `ui/service.js` and `bin/first-start.mjs`.

## Documents

- [Features](docs/features.md)
- [Changelog](CHANGELOG.md)

## Release

A push to `main` and a pull request run no workflow: a person runs the checks of `.github/workflows/ci.yml` with `gh workflow run ci.yml -R soksak-app/plugin-agents-clubhouse --ref main`, and a release runs them through `release.yml`. A person starts a release after verifying it locally with `gh workflow run release.yml -R soksak-app/plugin-agents-clubhouse --ref main`; the run runs the same checks, and the release gate of the kit releases the version that `package.json` declares only when the remote has no tag of it.
