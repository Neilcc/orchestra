#!/usr/bin/env bash
# Publish only the two archives that passed on their respective native runners.
set -euo pipefail
: "${GH_REPO:?}" "${GH_TOKEN:?}" "${ARM_RUN:?}" "${INTEL_RUN:?}" "${RELEASE_SHA:?}"
work=$(mktemp -d)
cd "$work"
api() { gh api "repos/$GH_REPO/$1"; }
version=$(api "contents/package.json?ref=$RELEASE_SHA" | jq -r .content | base64 -d | jq -r .version)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
tag="v$version"
for arch in x64 arm64; do
  run=$ARM_RUN
  if [[ $arch == x64 ]]; then run=$INTEL_RUN; fi
  [[ $run =~ ^[0-9]+$ ]]
  info=$(api "actions/runs/$run")
  jq -e --arg repo "$GH_REPO" '
    .event=="workflow_dispatch" and .head_branch=="main" and
    .head_repository.full_name==$repo and .path==".github/workflows/macos.yml"
  ' <<<"$info" >/dev/null
  sha=$(jq -r .head_sha <<<"$info")
  if [[ $sha != "$RELEASE_SHA" ]]; then
    # Only CI files may differ between a tested commit and the release tag.
    api "compare/$sha...$RELEASE_SHA" | jq -e '
      .status=="ahead" and (.files | length)<300 and
      all(.files[]; (.filename | startswith(".github/")) and ((.previous_filename // ".github/") | startswith(".github/")))
    ' >/dev/null
  fi
  api "actions/runs/$run/jobs?filter=all" | jq -e --arg arch "$arch" '
    any(.jobs[];
      .conclusion=="success" and (.name | endswith($arch + ")")) and
      any(.labels[]; if $arch=="arm64" then test("^macos-(15|26|latest)$") else endswith("-intel") end) and
      any(.steps[]; .name=="Validate the extracted archive and launch its GUI" and .conclusion=="success")
    )
  ' >/dev/null || { echo "Missing successful native $arch test on run $run"; exit 1; }
  name="Orchestra-mac-$arch"
  artifact=$(api "actions/runs/$run/artifacts" | jq -ce --arg name "$name" '
    [.artifacts[]|select(.name==$name and .expired==false)] | if length==1 then .[0] else error("expected one active archive") end')
  id=$(jq -r .id <<<"$artifact")
  digest=$(jq -r .digest <<<"$artifact")
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]
  echo "Fetching tested $arch archive from run $run (artifact $id)"
  api "actions/artifacts/$id/zip" > bundle.zip
  echo "${digest#sha256:}  bundle.zip" | sha256sum -c -
  unzip -q bundle.zip "$name.zip" "$name.zip.sha256"
  [[ $(cat "$name.zip.sha256") == "$(sha256sum "$name.zip")" ]]
  unzip -tq "$name.zip"
done
if [[ ${CHECK_ONLY:-false} == true ]]; then exit 0; fi
cat > notes.md <<NOTES
适用于 macOS 13 及以上。Apple 芯片选择 **arm64**，Intel 选择 **x64**。下载对应 ZIP，解压后将 Orchestra.app 拖入「应用程序」。

首次打开为演示模式，可在「模型与预算」配置服务。开发构建使用临时签名，未经 Apple Developer ID 签名或公证，Gatekeeper 可能阻止启动。

两个 ZIP 均已在相应架构上通过解压、签名校验和 GUI 启动测试。
[Apple 芯片测试](https://github.com/$GH_REPO/actions/runs/$ARM_RUN) · [Intel 测试](https://github.com/$GH_REPO/actions/runs/$INTEL_RUN)
NOTES
if gh release view "$tag" >/dev/null 2>&1; then
  echo "Release $tag already exists. Refusing to replace assets."
  exit 1
fi
gh release create "$tag" --target "$RELEASE_SHA" --title "Orchestra $tag for macOS" --notes-file notes.md --draft Orchestra-mac-*.zip Orchestra-mac-*.sha256
release=$(api releases | jq -er --arg tag "$tag" '.[]|select(.tag_name==$tag and .draft==true)|.id')
api "releases/$release/assets" > assets.json
for f in Orchestra-mac-*.zip Orchestra-mac-*.sha256; do
  jq -e --arg file "$f" --arg hash "sha256:$(sha256sum "$f" | cut -d' ' -f1)" 'any(.[]; .name==$file and .digest==$hash and .state=="uploaded")' assets.json >/dev/null
done
gh release edit "$tag" --draft=false
