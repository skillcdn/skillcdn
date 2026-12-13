#!/usr/bin/env bash
# Installs the self-hosting bundle on this host (deploy/README.md, "Installing with the script"):
# checks what it needs, writes the settings file with secrets of its own making when there is
# none, and brings the compose bundle up. Run again, it keeps every setting that is there and
# brings the bundle up on what it is told; nothing it writes is ever printed. The image it pulls
# is written to the settings by its digest, so the installation runs that image, whatever its
# tag means later, until this script is run again (ADR-0162).
#
# Usage: install.sh [options]
#
#   --image REF    the server image; unless said, the image of the release these files are of
#   --build        build the image from this checkout instead, as skillcdn:local
#   --verify       before anything is started, check that the image was built by the release
#                  workflow of the product's repository, with gh where it is signed in, else
#                  with cosign; offline, take only a bundle that was made with --verify
#   --url ORIGIN   the origin people and agents use, such as https://skills.example.com
#   --allow-host NAME
#                  another name people and agents reach it by, as many times as there are,
#                  added to ALLOWED_HOSTS; with a git host, naming one keeps it to its names too
#   --port PORT    the port of this host the server answers on (11188 unless said)
#   --packs DIR    serve the packs of this directory at /local/<owner>/<name>
#   --private      make those packs private (PACKS_ACCESS=token): read by a request with a token
#                  made for the pack, a member a grant covers and an administrator; either way,
#                  an administrator can still make an owner or a pack public or private
#   --publish      take packs published to it over the REST API (PACKS_PUBLISH=on): the api role
#                  writes the directory of --packs, which the user of the image has to be
#                  allowed to write; with no directory named, a volume of the installation
#                  holds the packs
#   --no-git-host  read repositories from no git host (GIT_HOSTS=none): the packs of --packs, of
#                  --publish or of the bundle are all it serves, and it answers only under
#                  localhost, an IP address, the host of --url and the --allow-host names, this
#                  host's own name unless one is given. It stays on at later runs: to undo it,
#                  take compose.no-git-host.yaml out of COMPOSE_FILE in .env and run this again
#   --meaning      the search by meaning: the embedding server beside the bundle
#   --rerank       the reranker as well; implies --meaning
#   --gpu          both on an NVIDIA GPU; implies --rerank
#   --offline      reach nothing outside this host: load the images kept beside this script,
#                  check every file against the bundle's digests, and never pull
#   --with FILE    a compose file of your own beside this script, laid over the bundle's; what
#                  a bundle was made with (bundle.sh --overlay) is on without it
#   --admin EMAIL  keep accounts of the installation's own (LOCAL_ACCOUNTS=true), with this
#                  email as the first administrator, made through the admin API once the server
#                  is up; needs --url, the one address people sign in at: on a network, the
#                  address its people open, not localhost or 127.0.0.1
#   --no-start     pull the image, write the settings and stop
#
# The server answers on every address of this host unless SKILLCDN_BIND in .env names one, such
# as 127.0.0.1 to keep it to this host; the admin API answers on 127.0.0.1 alone, at the port of
# SKILLCDN_ADMIN_PORT (11187 unless set). Set in the environment of this script, SKILLCDN_BIND,
# SKILLCDN_PORT and SKILLCDN_ADMIN_PORT win over .env, as they do for compose.
#
# It reads no secret from its arguments and takes none: the database password, the admin token
# and the key of the usage statistics are made here, written to .env beside this script with
# the owner alone allowed to read it, and stay there. The one secret it prints is the password
# the server makes for the first administrator under --admin, once, to be replaced at the first
# sign-in; it is in no file.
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
build=false
verify=false
url=""
port=""
packs=""
private=false
publish=false
no_git_host=false
allow=()
meaning=false
rerank=false
gpu=false
offline=false
start=true
with=()
admin=""

fail() {
  echo "install: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --image) [ $# -ge 2 ] || fail "--image takes an image reference"; image=$2; shift 2 ;;
    --build) build=true; shift ;;
    --verify) verify=true; shift ;;
    --url) [ $# -ge 2 ] || fail "--url takes an origin"; url=$2; shift 2 ;;
    --port) [ $# -ge 2 ] || fail "--port takes a port"; port=$2; shift 2 ;;
    --packs) [ $# -ge 2 ] || fail "--packs takes a directory"; packs=$2; shift 2 ;;
    --private) private=true; shift ;;
    --publish) publish=true; shift ;;
    --no-git-host) no_git_host=true; shift ;;
    --allow-host) [ $# -ge 2 ] || fail "--allow-host takes a host name"; allow+=("$2"); shift 2 ;;
    --meaning) meaning=true; shift ;;
    --rerank) meaning=true; rerank=true; shift ;;
    --gpu) meaning=true; rerank=true; gpu=true; shift ;;
    --offline) offline=true; shift ;;
    --with) [ $# -ge 2 ] || fail "--with takes a compose file"; with+=("$2"); shift 2 ;;
    --admin) [ $# -ge 2 ] || fail "--admin takes an email"; admin=$2; shift 2 ;;
    --no-start) start=false; shift ;;
    # The comment at the head of this file, from its second line to the first that is code.
    -h | --help) sed -n '2,/^[^#]/p' "$0" | sed -n 's/^# \{0,1\}//p'; exit 0 ;;
    *) fail "unknown option: $1 (see --help)" ;;
  esac
done

case "$url" in
  "" | http://* | https://*) ;;
  *) fail "--url is an origin with its scheme, such as https://skills.example.com" ;;
esac
case "$port" in
  "") ;;
  *[!0-9]*) fail "--port is a number" ;;
esac
# An email as the server takes one: one @, something on both sides, no space, 254 at most.
case "$admin" in
  "") ;;
  *[[:space:]]* | @* | *@ | *@*@*) fail "--admin takes an email, such as dana@example.com" ;;
  *@*) [ ${#admin} -le 254 ] || fail "--admin takes an email of 254 characters at most" ;;
  *) fail "--admin takes an email, such as dana@example.com" ;;
esac

# A host name as the server takes one in ALLOWED_HOSTS (ADR-0177): labels of letters, digits and
# hyphens with dots between, compared in lower case. One whose last label is a number is an IP
# address, or reads as one, and an IP address is answered as it is.
lower() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]'
}
host_name='^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$'
is_host_name() {
  [ ${#1} -le 253 ] && [[ $1 =~ $host_name ]]
}
is_address() {
  [[ ${1##*.} =~ ^[0-9]+$ ]]
}
# The names given, separated by spaces, which no name holds.
given_names=""
for name in ${allow[@]+"${allow[@]}"}; do
  name=$(lower "$name")
  is_host_name "$name" || fail "--allow-host takes a host name people reach the installation by, as packs.example: letters, digits, hyphens and dots, with no scheme and no port"
  ! is_address "$name" || fail "--allow-host takes a name, and $name is an IP address, or reads as one: the installation answers under an IP address as it is"
  given_names="$given_names $name"
done

if $build && [ -n "$image" ]; then
  fail "--build and --image name two different images"
fi
if $build && $offline; then
  fail "--build fetches what the image is built from; an offline installation takes its image from the bundle"
fi
if $build && $verify; then
  fail "--verify checks where an image of a registry came from; --build makes the image here"
fi

command -v docker >/dev/null 2>&1 || fail "docker is not installed"
docker compose version >/dev/null 2>&1 || fail "the compose plugin of docker is not installed (docker compose version)"
docker info >/dev/null 2>&1 || fail "the docker daemon does not answer; start it, or run this as a user who may use it"

# A value made of 32 random bytes, in hex: long enough for every secret the server reads.
secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

env_file=$here/.env

# The value of a setting in the file, or nothing.
setting() {
  [ -f "$env_file" ] || return 0
  sed -n "s/^$1=//p" "$env_file" | tail -n 1
}

# A variable compose.yaml is filled in with, read as compose reads it: from the environment where
# it is set, even empty, else from the settings file. What this script says of the ports is then
# what compose published.
compose_setting() {
  if [ -n "${!1+set}" ]; then
    printf '%s\n' "${!1}"
  else
    setting "$1"
  fi
}

# Writes a setting, in place of the line that set it before.
set_setting() {
  local key=$1 value=$2 rest
  rest=$(mktemp)
  if [ -f "$env_file" ]; then
    grep -v "^$key=" "$env_file" >"$rest" || true
  fi
  printf '%s=%s\n' "$key" "$value" >>"$rest"
  cat "$rest" >"$env_file"
  rm -f "$rest"
}

# Accounts of the installation's own (ADR-0171) are held to the one address people sign in at,
# and people sign in one way: what would stop the server is said here, before anything is pulled.
if [ -n "$admin" ]; then
  [ -n "$url" ] || [ -n "$(setting PUBLIC_URL)" ] ||
    fail "--admin needs the address people sign in at: name it with --url, such as --url https://skills.example.com"
  if [ -f "$env_file" ] && grep -q '^GITHUB_APP_[A-Z_]*=.' "$env_file"; then
    fail "people of this installation sign in at a git host (GITHUB_APP_* in $env_file); --admin is for one that keeps accounts of its own, and the two do not go together"
  fi
fi

# An installation without a git host (ADR-0168), set up so by this run or by one before: the
# packs of a directory are all it serves, and its server does not start without one. A run that
# names none, where neither the settings nor the bundle hold one, is refused before anything is
# pulled or written.
no_git_host_asked=$no_git_host
case ":$(setting COMPOSE_FILE):" in *:compose.no-git-host.yaml:*) no_git_host=true ;; esac
if $no_git_host && [ -z "$packs" ] && ! $publish && [ -z "$(setting PACKS_PATH)" ] &&
  ! { [ -f "$here/VERSION" ] && [ -d "$here/packs" ]; }; then
  case ":$(setting COMPOSE_FILE):" in
    *:compose.publish.yaml:*) ;;
    *) fail "an installation without a git host (--no-git-host) serves the packs of a directory alone: name one with --packs, or take published packs with --publish" ;;
  esac
fi
# Offline, a git host inside the network the settings name (GITHUB_API_URL) is reached, and any
# other is not: an address of a repository waits for it before it fails.
if $offline && ! $no_git_host && [ -z "$(setting GITHUB_API_URL)" ]; then
  echo "offline, the installation still has a git host unless --no-git-host says it has none, and every address of a repository fails slowly" >&2
fi

# The digest of what a `docker pull` fetched, read from what the pull printed: the digest of
# what the name meant in the registry at that moment. The same in bundle.sh.
pulled_digest() {
  sed -n 's/^Digest: \(sha256:[0-9a-f]\{64\}\)[[:space:]]*$/\1/p' | tail -n 1
}

# Checks that the image of a digest was built by the release workflow of the product's
# repository (ADR-0162): the attestation that workflow signed for the digest is asked of GitHub
# by gh, where gh is signed in, and is otherwise read by cosign beside the image in its
# registry. Says which of the two checked, in `verified`. The same in bundle.sh.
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

# The release these files are of: named by the bundle, else read from the checkout.
release=""
bundled=""
if [ -f "$here/VERSION" ]; then
  release=$(sed -n 's/^version=//p' "$here/VERSION")
  bundled=$(sed -n 's/^image=//p' "$here/VERSION")
  [ -n "$image" ] || image=$bundled
elif [ -f "$here/../packages/cli/package.json" ]; then
  release=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$here/../packages/cli/package.json" | head -n 1)
fi

if $offline; then
  if [ -f "$here/SHA256SUMS" ]; then
    echo "checking the files of the bundle against its digests"
    (cd "$here" && sha256sum -c --quiet SHA256SUMS) || fail "a file of the bundle is not what the bundle was made with; nothing was installed"
  elif $verify; then
    fail "--verify takes a bundle whose files are under its digests, and there is no SHA256SUMS beside this script"
  else
    echo "no SHA256SUMS beside this script: the files are taken as they are" >&2
  fi
  # Nothing can be asked of a registry here. What a bundle says of its image was written when
  # it was made, where the image was verified, and is under the digests just checked.
  if $verify; then
    how=""
    [ ! -f "$here/VERSION" ] || how=$(sed -n 's/^verified=//p' "$here/VERSION" | head -n 1)
    if [ -z "$how" ] || [ "$image" != "$bundled" ]; then
      fail "--verify takes a bundle made with bundle.sh --verify, and the image it names; this one does not say that the image was verified"
    fi
    echo "the bundle's image was verified when the bundle was made (with $how)"
  fi
  for archive in "$here"/images/*.tar "$here"/images/*.tar.gz; do
    [ -f "$archive" ] || continue
    echo "loading $(basename "$archive")"
    docker load -i "$archive" >/dev/null
  done
fi

if $build; then
  [ -f "$here/Dockerfile" ] && [ -f "$here/../package.json" ] || fail "--build needs the repository these files came from"
  image=skillcdn:local
  echo "building $image"
  docker build -f "$here/Dockerfile" -t "$image" "$here/.."
fi

# The image: the one this run names, or the bundle's; else the one the settings name, when it
# is the installation's own. An image of the releases' registry is not: it follows the release
# these files are of, so that running the script again from the files of a newer release moves
# the installation to that release.
pull=true
if [ -z "$image" ]; then
  kept=$(setting SKILLCDN_IMAGE)
  case "$kept" in
    "" | "$registry_image" | "$registry_image":* | "$registry_image"@*) image=$registry_image:${release:-latest} ;;
    *) image=$kept; pull=false ;;
  esac
fi
if $offline || $build; then
  pull=false
fi

# What a registry gives is written to the settings by its digest (ADR-0162): the settings then
# name one image, whatever its tag means later, and a restart or `docker compose up` runs that
# image until this script is run again. An image built or loaded here keeps its name.
if $pull; then
  echo "pulling $image"
  if said=$(docker pull "$image" 2>&1); then
    digest=$(printf '%s\n' "$said" | pulled_digest)
    [ -z "$digest" ] || image=${image%@*}@$digest
  elif docker image inspect "$image" >/dev/null 2>&1; then
    # No registry gave it now. The digest the settings hold for this name stays, where this
    # host still has that image.
    kept=$(setting SKILLCDN_IMAGE)
    if [ "${kept%@*}" = "${image%@*}" ] && docker image inspect "$kept" >/dev/null 2>&1; then
      image=$kept
    fi
    echo "no registry gave $image now: the image this host has is taken" >&2
  else
    fail "the image $image could not be pulled, and this host has none of that name: $(printf '%s\n' "$said" | tail -n 1)"
  fi
fi

if $verify && ! $offline; then
  case "$image" in
    *@sha256:*) ;;
    *) fail "--verify checks an image by the digest a registry knows it under, and $image has none: it was built or loaded on this host" ;;
  esac
  verify_provenance "$image" ||
    fail "where $image came from could not be verified, and nothing was installed. The images of the releases up to $unattested were published without an attestation, and so is an image of your own"
  echo "the release workflow of $source_repo built it (checked with $verified)"
fi

# The settings file: made once, readable by its owner alone, and never replaced.
umask 077
if [ ! -f "$env_file" ]; then
  echo "writing $env_file"
  : >"$env_file"
  set_setting POSTGRES_PASSWORD "$(secret)"
  set_setting ADMIN_TOKEN "$(secret)"
  set_setting USAGE_HASH_SECRET "$(secret)"
else
  echo "keeping the settings of $env_file"
  [ -n "$(setting POSTGRES_PASSWORD)" ] || fail "$env_file sets no POSTGRES_PASSWORD; set one, or move the file away to have one made"
fi
chmod 600 "$env_file" 2>/dev/null || true
set_setting SKILLCDN_IMAGE "$image"
# The compose files name the database's image and the inference server's by their digests, and
# an image loaded from a bundle answers to its name alone: offline, the settings name the two
# as the bundle carries them.
if $offline && [ -f "$here/VERSION" ]; then
  carried=$(sed -n 's/^database_image=//p' "$here/VERSION" | head -n 1)
  [ -z "$carried" ] || set_setting POSTGRES_IMAGE "$carried"
  carried=$(sed -n 's/^inference_image=//p' "$here/VERSION" | head -n 1)
  [ -z "$carried" ] || set_setting LLAMA_CPP_IMAGE "$carried"
fi
[ -z "$url" ] || set_setting PUBLIC_URL "${url%/}"
[ -z "$port" ] || set_setting SKILLCDN_PORT "$port"
if [ -n "$admin" ]; then
  set_setting LOCAL_ACCOUNTS true
  # The passwords of the accounts are hashed under it: made once and never replaced, since
  # another one would make every password wrong. The first administrator is made with the
  # admin token, through the admin API.
  [ -n "$(setting AUTH_SECRET)" ] || set_setting AUTH_SECRET "$(secret)"
  [ -n "$(setting ADMIN_TOKEN)" ] || set_setting ADMIN_TOKEN "$(secret)"
fi

# This host's own names, separated by commas: the one `hostname` gives, and the fully qualified
# one /etc/hosts gives beside it, where that differs. No name server is asked, which a closed
# network may not have. Never localhost or an IP address, which are answered as they are, and
# nothing the server would refuse.
own_names() {
  local short full="" line name found candidate
  short=$(lower "$(hostname 2>/dev/null || printf '%s' "${HOSTNAME:-}")")
  is_host_name "$short" && ! is_address "$short" && [ "$short" != localhost ] || return 0
  if [ -r /etc/hosts ]; then
    set -f
    while IFS= read -r line; do
      # shellcheck disable=SC2046 # the address and the names of the line, split where it splits them
      set -- $(lower "${line%%#*}")
      [ $# -gt 1 ] || continue
      shift
      found=false
      candidate=""
      for name in "$@"; do
        case "$name" in
          "$short") found=true ;;
          "$short".*) [ -n "$candidate" ] || candidate=$name ;;
        esac
      done
      if $found && [ -n "$candidate" ]; then
        full=$candidate
        break
      fi
    done </etc/hosts
    set +f
  fi
  printf '%s' "$short"
  if [ -n "$full" ] && is_host_name "$full"; then
    printf ',%s' "$full"
  fi
}
# The names it answers under beside localhost, an IP address and the host of PUBLIC_URL
# (ADR-0177): those given are added to the ones the settings hold. Set up here without a git
# host, with neither a name nor an origin, it answers under this host's own names.
named_here=""
if [ -n "$given_names" ]; then
  hosts=$(setting ALLOWED_HOSTS)
  for name in $given_names; do
    case ",$hosts," in *",$name,"*) ;; *) hosts=${hosts:+$hosts,}$name ;; esac
  done
  set_setting ALLOWED_HOSTS "$hosts"
elif $no_git_host_asked && [ -z "$(setting PUBLIC_URL)" ] && [ -z "$(setting ALLOWED_HOSTS)" ]; then
  named_here=$(own_names)
  [ -z "$named_here" ] || set_setting ALLOWED_HOSTS "$named_here"
fi

files=compose.yaml
if [ -n "$packs" ]; then
  [ -d "$packs" ] || fail "--packs names no directory: $packs"
  set_setting PACKS_PATH "$(cd "$packs" && pwd)"
fi
# What was turned on before stays on: the overlays are read back from the settings.
before=$(setting COMPOSE_FILE)
case ":$before:" in *:compose.publish.yaml:*) publish=true ;; esac
case ":$before:" in *:compose.meaning.yaml:*) meaning=true ;; esac
case ":$before:" in *:compose.rerank.yaml:*) rerank=true ;; esac
case ":$before:" in *:compose.gpu.yaml:*) gpu=true ;; esac
served=$(setting PACKS_PATH)
# Packs published to the deployment (ADR-0173): the api role writes the directory, the worker
# goes on reading it. Where no directory of this host is named, a volume of the installation
# holds them, which the user of the image owns from its first use; nothing is copied into it
# here, and a bundle's own directory is not written, since its digests cover it.
volume=false
if $publish && [ -z "$served" ]; then
  volume=true
fi
# The packs a bundle carries (bundle.sh --packs, ADR-0115): served from the bundle, ./packs
# beside this script, where the installation names no directory of its own, else put into that
# directory, each where no pack of its name is yet. A pack that is there is the installation's
# and is never replaced here.
if [ -f "$here/VERSION" ] && [ -d "$here/packs" ]; then
  if $volume; then
    echo "the packs of the bundle are left in $here/packs: this installation keeps its packs in a volume. Publish them to it, or name a directory with --packs"
  elif [ -z "$served" ]; then
    # No setting is written: the overlay looks beside the script, in whatever bundle that is.
    served=$here/packs
  else
    for pack in "$here"/packs/*/*/; do
      [ -d "$pack" ] || continue
      pack=${pack%/}
      name=${pack#"$here/packs/"}
      if [ -e "$served/$name" ]; then
        echo "keeping the pack $name of $served; remove it and run this again to take the bundle's"
      else
        mkdir -p "$served/$(dirname "$name")"
        cp -R "$pack" "$served/$name"
        echo "put the pack $name into $served"
      fi
    done
  fi
fi
if [ -n "$served" ] || $volume; then
  files=$files:compose.packs.yaml
fi
if $publish; then
  files=$files:compose.publish.yaml
  # The tokens that publish are made through the admin API, and the server asks for its token.
  [ -n "$(setting ADMIN_TOKEN)" ] || set_setting ADMIN_TOKEN "$(secret)"
fi
# Without a git host, GIT_HOSTS=none goes to the two roles the packs overlay gives the directory
# it needs. A line of the settings would reach migrate as well, which has none, and stop it.
if $no_git_host; then
  files=$files:compose.no-git-host.yaml
fi
if $private; then
  [ -n "$served" ] || $volume || fail "--private is about the packs of a directory: name one with --packs, or take published packs with --publish"
  set_setting PACKS_ACCESS token
fi
if $meaning; then
  files=$files:compose.meaning.yaml
  models=$(setting MODELS_DIR)
  models=${models:-$here/models}
  if ! ls "$models"/*.gguf >/dev/null 2>&1; then
    if $offline; then
      fail "the search by meaning needs its model files in $models; make the bundle with --models"
    fi
    echo "fetching the model files of the base profile"
    "$here/get-models.sh" "$models" base
  fi
fi
# A pack of the directory may be private, every pack with --private or any an administrator
# makes so later (ADR-0180): what is not public is embedded where the deployment says it is, and
# the embedding server here is the installation's own.
if $meaning && { [ -n "$served" ] || $volume; } && [ -z "$(setting EMBEDDINGS_SCOPE)" ]; then
  set_setting EMBEDDINGS_SCOPE all
fi
if $rerank; then files=$files:compose.rerank.yaml; fi
if $gpu; then files=$files:compose.gpu.yaml; fi
# The overlays of whoever made the bundle or installs it, laid over the bundle's own, last: the
# ones the bundle names, the ones turned on before, and the ones named now.
own=""
[ ! -f "$here/VERSION" ] || own=$(sed -n 's/^overlays=//p' "$here/VERSION")
own=$own:$before
for file in ${with[@]+"${with[@]}"}; do
  own=$own:$file
done
old_ifs=$IFS
IFS=:
for file in $own; do
  case ":$files:" in *":$file:"*) continue ;; esac
  case "$file" in
    "" | compose.yaml | compose.packs.yaml | compose.publish.yaml | compose.no-git-host.yaml | compose.meaning.yaml | compose.rerank.yaml | compose.gpu.yaml) continue ;;
    */* | *:*) IFS=$old_ifs; fail "an overlay is a compose file beside this script, by its name: $file" ;;
  esac
  [ -f "$here/$file" ] || { IFS=$old_ifs; fail "there is no $file beside this script"; }
  files=$files:$file
done
IFS=$old_ifs
# Read by compose from this file, so that `docker compose` in this directory means the bundle
# as it was installed, overlays included.
set_setting COMPOSE_PATH_SEPARATOR ":"
set_setting COMPOSE_FILE "$files"

if ! $start; then
  echo "settings written; bring the bundle up with: (cd $here && docker compose up -d)"
  if [ -n "$named_here" ]; then
    echo "it answers under localhost, an IP address and this host's own names, $named_here, written to ALLOWED_HOSTS; run this again with --allow-host NAME to add one"
  fi
  if $publish && ! $volume; then
    echo "published packs are written into $served by the user of the image, which has to be allowed to write it"
  fi
  [ -z "$admin" ] || echo "the first administrator is made once the server is up: run this again with --admin $admin and without --no-start"
  exit 0
fi

# Where packs are published into a directory of this host, the api role writes it as the user
# of the image, who is nobody of this host. The image is asked before anything starts, so that
# a directory it may not write is said here, with what mends it, and not by a server that does
# not come up.
if $publish && ! $volume; then
  as=(docker run --rm --entrypoint sh)
  if $offline; then
    as+=(--pull never)
  fi
  uid=$("${as[@]}" "$image" -c 'id -u') || fail "the image $image could not be run to see who writes the packs"
  # A pack is exchanged by renaming it, which takes the directory, each owner's and each pack's.
  # The shell of the image expands the command, not this one.
  # shellcheck disable=SC2016
  if ! "${as[@]}" -v "$served:/packs" "$image" -c 'test -z "$(find /packs -maxdepth 2 -type d ! -writable -print -quit)"' >/dev/null 2>&1; then
    fail "the api role writes $served as uid $uid, the user of the image, and may not write it or a pack in it. Give it the directory with what it holds (chown -R $uid $served), then run this again"
  fi
fi

cd "$here"
if $offline; then
  docker compose up -d --pull never
else
  docker compose up -d
fi

listening=$(compose_setting SKILLCDN_PORT)
listening=${listening:-11188}
# Where the admin API answers (ADR-0169): a port of its own, published on this host alone.
# Whatever this script asks of the admin API, it asks there.
admin_port=$(compose_setting SKILLCDN_ADMIN_PORT)
admin_url=http://127.0.0.1:${admin_port:-11187}
# Where the server is published: every address of this host unless the settings name one.
bind=$(compose_setting SKILLCDN_BIND)
bind=${bind:-0.0.0.0}
case "$bind" in
  0.0.0.0 | :: | "[::]") at=127.0.0.1; others=${HOSTNAME:-$(hostname 2>/dev/null || echo this-host)} ;;
  127.* | ::1 | "[::1]" | localhost) at=$bind; others="" ;;
  *) at=$bind; others=$bind ;;
esac
echo "waiting for the server to be ready"
ready=false
for _ in $(seq 1 60); do
  id=$(docker compose ps -q api 2>/dev/null || true)
  if [ -n "$id" ] && [ "$(docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null)" = healthy ]; then
    ready=true
    break
  fi
  sleep 2
done
$ready || fail "the server did not become ready; see: (cd $here && docker compose logs migrate api)"

# The first administrator (ADR-0171), made through the admin API from inside the api container,
# which has the admin token in its environment: the token is in no command line of this host,
# and the email reaches the script as an argument, never as code. The answer's password is the
# one secret this script prints, once, among the closing lines; an account the email has
# already is left as it is. Made before those lines are written, so that they say how it went.
# The accounts are listed first and the account made only where the email has none: a refused
# making would be an event of the audit record at every later run, at the head of the latest.
made=""
password=""
if [ -n "$admin" ]; then
  # Run by node in the container; the shell of this host expands nothing in it.
  # shellcheck disable=SC2016
  make_admin='
    const accounts = `http://127.0.0.1:${process.env.ADMIN_PORT}/admin/v1/accounts`;
    const authorization = `Bearer ${process.env.ADMIN_TOKEN}`;
    const email = process.argv[1];
    const refused = (response, body) => {
      process.stderr.write(`the admin API answered ${response.status} ${body.error?.code ?? ""}: ${body.error?.message ?? ""}\n`);
      process.exit(1);
    };
    (async () => {
      const listed = await fetch(accounts, { headers: { authorization } });
      const list = await listed.json().catch(() => ({}));
      if (listed.status !== 200 || !Array.isArray(list.items)) refused(listed, list);
      if (list.items.some((account) => String(account.email).toLowerCase() === email.toLowerCase())) process.exit(3);
      const response = await fetch(accounts, {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        body: JSON.stringify({ email, role: "admin" }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 201 && typeof body.password === "string") {
        process.stdout.write(`${body.password}\n`);
        return;
      }
      if (body.error?.code === "account.exists") process.exit(3);
      refused(response, body);
    })().catch((error) => {
      process.stderr.write(`the admin API did not answer: ${error.message}\n`);
      process.exit(1);
    });'
  made=0
  password=$(docker compose exec -T api node -e "$make_admin" "$admin") || made=$?
fi

# Accounts of the installation's own sign in at the origin of PUBLIC_URL alone (ADR-0171): a
# sign-in, and every request of a session that changes something, from another origin is refused.
# A PUBLIC_URL of localhost, 127.* or ::1 is then an address only this host reaches.
public=$(setting PUBLIC_URL)
accounts=false
[ "$(setting LOCAL_ACCOUNTS)" != true ] || accounts=true
public_here=false
if [ -n "$public" ]; then
  public_host=${public#*://}
  public_host=${public_host%%/*}
  public_host=${public_host##*@}
  case "$public_host" in
    "["*) public_host=${public_host%%]*}] ;;
    *) public_host=${public_host%%:*} ;;
  esac
  case "$(lower "$public_host")" in
    localhost | 127.* | "[::1]") public_here=true ;;
  esac
fi
# Where people and agents reach it: at the origin of the settings, where there is one that is not
# this host's alone, and at the names it answers under. An installation that keeps to its names
# (ADR-0177), one without a git host or one given names, answers under those of ALLOWED_HOSTS and
# an IP address alone; any other, under whatever name reaches this host.
hosts=$(setting ALLOWED_HOSTS)
keeps_names=false
addresses=()
[ -z "$public" ] || $public_here || addresses+=("$public")
if $no_git_host || [ -n "$hosts" ]; then
  keeps_names=true
  old_ifs=$IFS
  IFS=,
  for name in $hosts; do
    name=$(lower "${name// /}")
    [ -z "$name" ] || addresses+=("http://$name:$listening")
  done
  IFS=$old_ifs
elif [ -n "$others" ]; then
  addresses+=("http://$others:$listening")
fi
# Addresses in a row, as a sentence lists them: `a`, `a or b`, `a, b or c`.
listed() {
  local row=""
  while [ $# -gt 1 ]; do
    row="${row:+$row, }$1"
    shift
  done
  printf '%s' "${row:+$row or }${1:-}"
}
reach=$(listed ${addresses[@]+"${addresses[@]}"})
provenance=""
if $verify && $offline; then
  provenance="built by the release workflow of $source_repo, checked with $how when the bundle was made"
elif $verify; then
  provenance="built by the release workflow of $source_repo, checked with $verified"
fi

echo
echo "SkillCDN ${release:+$release }is running at http://$at:$listening (image $image${provenance:+, $provenance})."
if [ -z "$others" ]; then
  echo "Only this host reaches it (SKILLCDN_BIND=$bind)."
else
  if [ -n "$reach" ] && $keeps_names; then
    echo "Other machines reach it at $reach, and at an IP address of this host, wherever this host's firewall lets them in."
  elif [ -n "$reach" ]; then
    echo "Other machines reach it at $reach, wherever this host's firewall lets them in."
  else
    echo "Other machines reach it at an IP address of this host, port $listening, wherever this host's firewall lets them in."
  fi
  if $keeps_names && [ -z "$reach" ]; then
    echo "It answers under no name but localhost: run this again with --allow-host NAME or --url ORIGIN to give it one."
  elif $keeps_names && [ -n "$named_here" ]; then
    echo "It answers under no other name, this host's own written to ALLOWED_HOSTS: run this again with --allow-host NAME to add one."
  elif $keeps_names; then
    echo "It answers under no other name: run this again with --allow-host NAME to add one."
  fi
  # A trial on this host alone is no mistake, so this warns and fails nothing.
  if $accounts && $public_here; then
    echo "Warning: people on other machines read here but sign in only at $public, which only this host reaches. Run this again with --url naming this host as they reach it, such as --url http://<name or IP address of this host>:$listening, or set SKILLCDN_BIND=127.0.0.1 in $env_file to keep the installation to this host."
  else
    [ -z "$public" ] || ! $accounts ||
      echo "People sign in, and approve the code a command connects with, at $public alone; at the other addresses they read without signing in."
    echo "To keep it to this host, set SKILLCDN_BIND=127.0.0.1 in $env_file and run this again."
  fi
fi
if $volume; then
  echo "Packs: one published to it is served at /local/<owner>/<name>, and kept in the volume packs of the installation."
elif [ -n "$served" ]; then
  echo "Packs: a directory <owner>/<name> under $served is served at /local/<owner>/<name>."
fi
[ "$(setting PACKS_ACCESS)" != token ] || echo "They are read with a token only: make one per agent with POST $admin_url/admin/v1/pack-tokens (deploy/README.md)."
if [ -n "$(setting ADMIN_TOKEN)" ]; then
  echo "The admin API answers on this host alone, at $admin_url/admin/v1, to the ADMIN_TOKEN of $env_file, which holds the settings and secrets."
else
  echo "Settings and secrets: $env_file."
fi
case "$made" in
  0)
    echo "The first administrator is $admin. Sign in at $public with that email and this password, made by the server and shown this once:"
    echo "  $password"
    echo "It signs nobody in by itself: the sign-in asks for a password of your own, and that one signs you in."
    ;;
  3)
    echo "$admin is an account of this installation already: nothing of it was changed, its password included. A new password is made for an account through the admin API (deploy/README.md, \"People of the installation\")."
    ;;
esac
[ -z "$public" ] || ! $accounts ||
  echo "Administrators manage people, grants, tokens, packs and who reads them at $public/manage, after they sign in."
if $publish; then
  # The line with the token is printed to be run, never run here: it reads the operator's token
  # from the settings into that one command, so the token is in nothing this script writes out.
  if [ -n "$public" ] && $accounts; then
    echo "A member an administrator granted publishing connects the command with: skillcdn login --url $public local/<owner>[/<name>] --publish"
    echo "For an author without an account, make a token to publish, one per author's agent; the ADMIN_TOKEN publishes nothing (deploy/README.md, \"Publishing to the directory\"):"
  else
    echo "A pack is published with a token made to publish, one per author's agent; the ADMIN_TOKEN publishes nothing and is taken by the admin API alone. To make one (deploy/README.md, \"Publishing to the directory\"):"
  fi
  echo "  SKILLCDN_ADMIN_TOKEN=\$(sed -n 's/^ADMIN_TOKEN=//p' \"$env_file\") skillcdn admin tokens new local/<owner>/<name> --label \"<whose it is>\" --may publish --url $admin_url"
fi
[ -z "$others" ] || echo "Requests arrive in plain HTTP, tokens with them: put TLS in front where the network is not trusted (deploy/README.md, \"Behind a reverse proxy\")."
case "$made" in
  "" | 0 | 3) ;;
  *) fail "the first administrator could not be made, and the installation runs without one; run this again with --admin $admin, or make one through the admin API (deploy/README.md, \"People of the installation\")" ;;
esac
