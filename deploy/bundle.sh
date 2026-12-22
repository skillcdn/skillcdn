#!/usr/bin/env bash
# Makes the bundle an installation without internet is made from (deploy/README.md, "An
# installation without internet"): run where there is internet, it puts the images, these files
# and, when asked, the model files of the search by meaning into one directory, with the digest
# of every file. Carry the directory over, and run its install.sh with --offline. The database's
# image and the inference server's are the ones the compose files beside this script name, by
# their digests (ADR-0162).
#
# Usage: bundle.sh [options] [directory]
#
#   --image REF       the server image to take along; unless said, the image of the release
#                     this checkout is of. An image this host built (skillcdn:local) is taken
#                     as it is, with --no-pull
#   --platform P      the platform of the installation, linux/amd64 or linux/arm64; unless
#                     said, this machine's
#   --models "P..."   the model files of these profiles of get-models.sh (base, quality,
#                     quality-4bit, cpu-reranker, kure), and the image of the inference server
#   --gpu             the inference server's image for NVIDIA GPUs instead
#   --no-pull         take the images this host has, and fetch none
#   --verify          make the bundle only if the server image was built by the release
#                     workflow of the product's repository: checked with gh where it is signed
#                     in, else with cosign, and written into VERSION
#
# What you add to the product for the installations you make (ADR-0115), each as many times as
# there are:
#
#   --packs DIR       the packs of DIR, <owner>/<name> each, without their .git: install.sh
#                     serves them, or puts them into the directory the installation serves
#   --add-image REF   another image to take along: what an overlay of yours runs
#   --overlay FILE    a compose file of yours, compose.<name>.yaml, laid over the bundle's:
#                     install.sh turns it on
#   --add PATH        a file or a directory of yours to take along beside these files: what an
#                     overlay mounts, a manual
#
# The directory is ./skillcdn-bundle unless named. No settings and no secret go into a bundle:
# a file named .env among what you add is refused. What you add is named in VERSION and is under
# the digests like everything else.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
registry_image=ghcr.io/skillcdn/skillcdn
# Who builds the image of a release, which --verify checks: the release workflow of the
# product's repository on its main branch, as GitHub Actions names the job that signed.
source_repo=skillcdn/skillcdn
builder=https://github.com/$source_repo/.github/workflows/release.yml@refs/heads/main
issuer=https://token.actions.githubusercontent.com
# The last release whose image was published before images were attested.
unattested=0.6.6

image=""
platform=""
models=""
gpu=false
pull=true
verify=false
out=""
packs=()
more_images=()
overlays=()
adds=()

fail() {
  echo "bundle: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --image) [ $# -ge 2 ] || fail "--image takes an image reference"; image=$2; shift 2 ;;
    --platform) [ $# -ge 2 ] || fail "--platform takes a platform"; platform=$2; shift 2 ;;
    --models) [ $# -ge 2 ] || fail "--models takes the profiles, in one argument"; models=$2; shift 2 ;;
    --gpu) gpu=true; shift ;;
    --no-pull) pull=false; shift ;;
    --verify) verify=true; shift ;;
    --packs) [ $# -ge 2 ] || fail "--packs takes a directory"; packs+=("$2"); shift 2 ;;
    --add-image) [ $# -ge 2 ] || fail "--add-image takes an image reference"; more_images+=("$2"); shift 2 ;;
    --overlay) [ $# -ge 2 ] || fail "--overlay takes a compose file"; overlays+=("$2"); shift 2 ;;
    --add) [ $# -ge 2 ] || fail "--add takes a file or a directory"; adds+=("$2"); shift 2 ;;
    -h | --help) sed -n '2,37p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) fail "unknown option: $1 (see --help)" ;;
    *) [ -z "$out" ] || fail "one directory, not two: $1"; out=$1; shift ;;
  esac
done

if $verify && ! $pull; then
  fail "--verify checks the image as its registry gives it; --no-pull takes the image this host has"
fi

command -v docker >/dev/null 2>&1 || fail "docker is not installed"
command -v sha256sum >/dev/null 2>&1 || fail "sha256sum is not installed"
[ -f "$here/../packages/cli/package.json" ] || fail "run this from the repository: the release is read from it"

# The digest of what a `docker pull` fetched, read from what the pull printed: the digest of
# what the name meant in the registry at that moment. The same in install.sh.
pulled_digest() {
  sed -n 's/^Digest: \(sha256:[0-9a-f]\{64\}\)[[:space:]]*$/\1/p' | tail -n 1
}

# Checks that the image of a digest was built by the release workflow of the product's
# repository (ADR-0162): the attestation that workflow signed for the digest is asked of GitHub
# by gh, where gh is signed in, and is otherwise read by cosign beside the image in its
# registry. Says which of the two checked, in `verified`. The same in install.sh.
verified=""
verify_provenance() {
  local ref=$1
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    echo "verifying where $ref came from, with gh"
    gh attestation verify "oci://$ref" --repo "$source_repo" --cert-identity "$builder" || return 1
    verified=gh
  elif command -v cosign >/dev/null 2>&1; then
    echo "verifying where $ref came from, with cosign"
    cosign verify-attestation --type slsaprovenance1 --certificate-oidc-issuer "$issuer" \
      --certificate-identity "$builder" "$ref" >/dev/null || return 1
    verified=cosign
  else
    fail "--verify needs gh, signed in (gh auth login), or cosign 3 or newer, and this host has neither"
  fi
}

# The image a compose file beside this script names for a variable nothing sets, the default
# of `${NAME:-image}`: what an installation runs, named with its digest.
default_image() {
  sed -n "s/^ *image: \${$2:-\(.*\)}[[:space:]]*\$/\1/p" "$here/$1" | head -n 1
}

release=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$here/../packages/cli/package.json" | head -n 1)
[ -n "$release" ] || fail "the release of this checkout could not be read"
image=${image:-$registry_image:$release}
out=${out:-skillcdn-bundle}
[ ! -e "$out" ] || fail "$out is there already; name another directory, or remove it"

# What the maker adds is checked before anything is fetched or written.
own="compose.yaml compose.packs.yaml compose.publish.yaml compose.no-git-host.yaml compose.meaning.yaml compose.rerank.yaml compose.gpu.yaml"
taken="$own install.sh get-models.sh README.md .env.example LICENSE NOTICE THIRD-PARTY-NOTICES.md TRADEMARKS.md VERSION SHA256SUMS images models packs"
for dir in ${packs[@]+"${packs[@]}"}; do
  [ -d "$dir" ] || fail "--packs names no directory: $dir"
  [ -z "$(find "$dir" -name .git -prune -o -name .env -print | head -n 1)" ] ||
    fail "a pack of $dir holds a settings file (.env); a bundle carries no settings and no secret"
done
for file in ${overlays[@]+"${overlays[@]}"}; do
  [ -f "$file" ] || fail "--overlay names no file: $file"
  name=$(basename "$file")
  case "$name" in
    compose.*.yaml) ;;
    *) fail "an overlay is named compose.<name>.yaml, so that it stands beside the bundle's: $name" ;;
  esac
  case " $own " in *" $name "*) fail "$name is a file of the bundle; name your overlay otherwise" ;; esac
  taken="$taken $name"
done
for path in ${adds[@]+"${adds[@]}"}; do
  [ -e "$path" ] || fail "--add names nothing: $path"
  name=$(basename "$path")
  case " $taken " in *" $name "*) fail "$name is in the bundle already; name what you add otherwise" ;; esac
  taken="$taken $name"
  # The settings of an installation are made on its host: none travels, and no secret with them.
  if [ "$name" = .env ] || [ -n "$(find "$path" -name .env -print 2>/dev/null | head -n 1)" ]; then
    fail "$path holds a settings file (.env); a bundle carries no settings and no secret"
  fi
done

database_image=$(default_image compose.yaml POSTGRES_IMAGE)
[ -n "$database_image" ] || fail "compose.yaml beside this script names no image for the database"
inference_image=""
if [ -n "$models" ] || $gpu; then
  if $gpu; then
    inference_image=$(default_image compose.gpu.yaml LLAMA_CPP_IMAGE)
  else
    inference_image=$(default_image compose.meaning.yaml LLAMA_CPP_IMAGE)
  fi
  [ -n "$inference_image" ] || fail "the compose files beside this script name no image for the inference server"
fi

# The images, before anything is written. A reference with a digest is pulled by the digest and
# saved under its name without it: a loaded image answers to its name alone, and install.sh
# tells the installation's settings the names (ADR-0162).
image_digest=""
names=""
for ref in "$image" "$database_image" ${inference_image:+"$inference_image"} ${more_images[@]+"${more_images[@]}"}; do
  name=${ref%@*}
  if $pull; then
    echo "pulling $ref"
    said=$(docker pull ${platform:+--platform "$platform"} "$ref" 2>&1) ||
      fail "the image $ref could not be pulled: $(printf '%s\n' "$said" | tail -n 1)"
    [ "$name" = "$ref" ] || docker tag "$ref" "$name"
    [ "$ref" != "$image" ] || image_digest=$(printf '%s\n' "$said" | pulled_digest)
  else
    docker image inspect "$name" >/dev/null 2>&1 || fail "this host has no image $name, and --no-pull fetches none"
  fi
  names="$names $name"
done

if $verify; then
  [ -n "$image_digest" ] || fail "--verify checks an image by the digest its registry knows it under, and the pull of $image named none"
  verify_provenance "${image%@*}@$image_digest" ||
    fail "where $image came from could not be verified, and no bundle was made. The images of the releases up to $unattested were published without an attestation, and so is an image of your own"
fi

mkdir -p "$out/images" "$out/models"
out=$(cd "$out" && pwd)

# These files, as the installation runs them. The settings file is the installation's own.
for file in compose.yaml compose.packs.yaml compose.publish.yaml compose.no-git-host.yaml compose.meaning.yaml compose.rerank.yaml compose.gpu.yaml install.sh get-models.sh README.md; do
  cp "$here/$file" "$out/$file"
done
cp "$here/../.env.example" "$out/.env.example"
cp "$here/../LICENSE" "$here/../NOTICE" "$here/../THIRD-PARTY-NOTICES.md" "$here/../TRADEMARKS.md" "$out/"
chmod +x "$out/install.sh" "$out/get-models.sh"

# What the maker adds: the packs without their histories, the overlays beside the bundle's
# compose files, and the files they need.
for dir in ${packs[@]+"${packs[@]}"}; do
  mkdir -p "$out/packs"
  (cd "$dir" && tar -cf - --exclude=.git .) | (cd "$out/packs" && tar -xf -)
done
overlay_names=""
for file in ${overlays[@]+"${overlays[@]}"}; do
  cp "$file" "$out/"
  overlay_names="${overlay_names:+$overlay_names:}$(basename "$file")"
done
for path in ${adds[@]+"${adds[@]}"}; do
  cp -R "$path" "$out/"
done

echo "saving the images"
# shellcheck disable=SC2086
docker save $names | gzip >"$out/images/images.tar.gz"

# What was taken along, by the digest a registry knows it under where it has one.
{
  echo "version=$release"
  echo "image=${image%@*}"
  # The digest the registry gave the server image under, and what checked where it came from.
  [ -z "$image_digest" ] || echo "image_digest=$image_digest"
  [ -z "$verified" ] || echo "verified=$verified"
  # The names the other images are loaded under, which install.sh tells the settings.
  echo "database_image=${database_image%@*}"
  [ -z "$inference_image" ] || echo "inference_image=${inference_image%@*}"
  # The overlays of the maker, which install.sh turns on, and whether packs came along.
  [ -z "$overlay_names" ] || echo "overlays=$overlay_names"
  [ ! -d "$out/packs" ] || echo "packs=packs"
  for ref in $names; do
    echo "# $ref $(docker image inspect --format '{{.Id}} {{join .RepoDigests " "}}' "$ref")"
  done
} >"$out/VERSION"

if [ -n "$models" ]; then
  # shellcheck disable=SC2086
  "$here/get-models.sh" "$out/models" $models
fi

echo "writing the digests"
(cd "$out" && find . -type f ! -name SHA256SUMS | LC_ALL=C sort | while IFS= read -r file; do sha256sum "$file"; done >SHA256SUMS)

echo
echo "The bundle is in $out ($(du -sh "$out" | cut -f1))."
[ -z "$verified" ] || echo "Where its server image came from was verified with $verified, and its VERSION says so."
echo "Carry the directory to the installation and run: ./install.sh --offline [--no-git-host] [--packs DIR]${models:+ --meaning}"
