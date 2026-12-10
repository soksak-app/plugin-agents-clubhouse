# soksak-plugin-agents-clubhouse

[English](README.md)

프로젝트의 여러 coding agent를 위한 대화 방 하나를 두는 soksak plugin이다.

방에는 agents plugin의 group 하나가 지정되고, 방의 member는 그 group의 member이며 각각 agents service가 열고 소유하는 owned terminal session(`agents.session.start`)으로 시작한다. 입력창의 메시지는 `@이름`이나 `@all`로 mention한 member에게, 그다음 group의 leader에게 가고, mention이 없는 메시지는 leader에게만 간다. 각 member는 자기 session에서 답하고 방은 그것을 agents plugin으로 읽는다. `message.send`는 메시지가 전달되면 끝나고, conversation status가 답을 담는다. 방은 대화를 보여 주며 restart 너머로 tab의 group, mode, 대화를 유지한다([room](docs/spec/room.ko.md)).

## 개발

```
make install
make test && make check && make build
```

`make pack OUT=<folder>`는 `plugin.json`, `ui/room.json`, `ui/service.html`, `ui/service.js`, `bin/first-start.mjs`를 담은 release를 쓴다.

## 문서

- [Features](docs/features.ko.md)
- [변경 기록](CHANGELOG.ko.md)

## Release

`main` push와 pull request는 workflow를 실행하지 않는다. 사람이 `gh workflow run ci.yml -R soksak-app/plugin-agents-clubhouse --ref main`으로 `.github/workflows/ci.yml`의 검사를 실행하고, release는 `release.yml`을 통해 그 검사를 실행한다. 사람이 로컬에서 확인한 뒤 `gh workflow run release.yml -R soksak-app/plugin-agents-clubhouse --ref main`으로 release를 시작한다. 그 run은 같은 검사를 실행하고, kit의 release gate는 원격에 tag가 없을 때만 `package.json`이 선언한 version을 release한다.
