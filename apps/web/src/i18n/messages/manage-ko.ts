import type { ManageMessages, RecordEvent, RecordWho } from "./manage-en.js";

// 서버 관리 페이지(ADR-0175)의 한국어 문구. 이 페이지를 담은 번들 조각만 가져온다.
// 이름표나 이메일처럼 바뀌는 말 뒤에는 조사를 바로 붙이지 않고 "님", "팩", "토큰" 같은 말을
// 사이에 둔다. 받침에 따라 달라지는 조사가 틀리지 않게 하기 위해서다.

const size = (bytes: number): string => {
  if (bytes < 1024) {
    return `${bytes.toLocaleString("ko")}바이트`;
  }
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString("ko", { maximumFractionDigits: 1 })}${units[unit]}`;
};

const count = (value: number): string => value.toLocaleString("ko");

/** 문장 앞의 한 사람: 주어로 쓰는 꼴. */
const subject = (who: RecordWho): string => {
  switch (who.kind) {
    case "operator":
      return "서버 관리자가";
    case "nobody":
      return "알 수 없는 사용자가";
    case "account":
      return `${who.name} 님이`;
    case "token":
      return `‘${who.name}’ 토큰이`;
  }
};

/** 한 사람을 이름처럼 쓰는 꼴: 문장을 만들지 못한 일 앞에 붙는다. */
const noun = (who: RecordWho): string => {
  switch (who.kind) {
    case "operator":
      return "서버 관리자";
    case "nobody":
      return "알 수 없는 사용자";
    case "account":
      return who.name;
    case "token":
      return `‘${who.name}’ 토큰`;
  }
};

const sentence = (event: RecordEvent): string => {
  const who = subject(event.who);
  const on = event.on;
  const either = (did: string, tried: string): string => `${who} ${event.done ? did : tried}`;
  const person = on === null ? "사람을" : `${on} 님을`;
  const personOf = on === null ? "어떤 사람의" : `${on} 님의`;
  const pack = on === null ? "팩" : `${on} 팩`;
  const reach = event.reach ?? "팩";
  switch (event.action) {
    case "account.signed_in":
      return either("로그인했어요", "로그인하려 했어요");
    case "account.sign_in_refused":
      return on === null ? "로그인을 거부했어요" : `${on} 계정의 로그인을 거부했어요`;
    case "account.password_changed":
      return either("새 비밀번호를 정했어요", "비밀번호를 바꾸려 했어요");
    case "account.made":
      return either(`${person} 추가했어요`, `${person} 추가하려 했어요`);
    case "account.changed":
      return either(`${personOf} 정보를 바꿨어요`, `${personOf} 정보를 바꾸려 했어요`);
    case "account.password_reset":
      return either(
        `${personOf} 비밀번호를 재설정했어요`,
        `${personOf} 비밀번호를 재설정하려 했어요`,
      );
    case "account.disabled":
      return either(
        `${personOf} 계정 사용을 중지했어요`,
        `${personOf} 계정 사용을 중지하려 했어요`,
      );
    case "account.enabled":
      return either(
        `${personOf} 계정을 다시 사용하게 했어요`,
        `${personOf} 계정을 다시 사용하게 하려 했어요`,
      );
    case "grant.made": {
      const what = `${on === null ? "" : `${on} 님에게 `}${reach} ${event.may === "publish" ? "게시를" : "읽기를"}`;
      return either(`${what} 허용했어요`, `${what} 허용하려 했어요`);
    }
    case "grant.removed":
      return either(
        `${personOf} ${reach} 권한을 거뒀어요`,
        `${personOf} ${reach} 권한을 거두려 했어요`,
      );
    case "pack_token.made":
      return on === null
        ? either("토큰 하나를 만들었어요", "토큰을 만들려 했어요")
        : either(`‘${on}’ 토큰을 만들었어요`, `‘${on}’ 토큰을 만들려 했어요`);
    case "pack_token.ended":
      return on === null
        ? either("토큰 하나의 연결을 끊었어요", "토큰의 연결을 끊으려 했어요")
        : either(`토큰 ‘${on}’의 연결을 끊었어요`, `토큰 ‘${on}’의 연결을 끊으려 했어요`);
    case "pack.published":
      return either(`${pack}을 게시했어요`, `${pack}을 게시하려 했어요`);
    case "pack.restored":
      return either(`${pack}의 이전 버전을 되돌렸어요`, `${pack}의 이전 버전을 되돌리려 했어요`);
    case "pack.withdrawn":
      return either(`${pack}을 내렸어요`, `${pack}을 내리려 했어요`);
    case "index.requested":
      return either(`${pack}의 색인을 요청했어요`, `${pack}의 색인을 요청하려 했어요`);
    case "pack.visibility_set": {
      const set = event.visibility ?? null;
      const what = set?.owner === true ? `${on ?? "어떤 소유자"}의 모든 팩` : pack;
      if (set === null) {
        return either(`${what}의 공개 범위를 바꿨어요`, `${what}의 공개 범위를 바꾸려 했어요`);
      }
      if (set.to === "unset") {
        const above = set.owner ? "서버 기본값" : "상위 설정";
        return either(
          `${what}이 ${above}을 따르게 했어요`,
          `${what}이 ${above}을 따르게 하려 했어요`,
        );
      }
      const to = set.to === "private" ? "비공개로" : "공개로";
      return either(`${what}을 ${to} 바꿨어요`, `${what}을 ${to} 바꾸려 했어요`);
    }
    case "operator.refused":
      return "관리 API로 온 요청을 거부했어요";
    default:
      return `${noun(event.who)}: ${event.named}`;
  }
};

export const manageKo: ManageMessages = {
  metaTitle: "서버 관리 | SkillCDN",
  title: "서버 관리",
  navigation: "서버 관리 메뉴",
  sections: {
    overview: "한눈에 보기",
    people: "사람",
    tokens: "토큰",
    packs: "팩",
    record: "기록",
  },
  size,
  failed: "처리하지 못했어요",
  cancel: "취소",
  done: "완료",
  close: "닫기",
  andMore: (more: number) => `외 ${count(more)}개`,
  reach: {
    all: "모든 팩",
    owner: (owner: string) => `${owner}의 모든 팩`,
    pack: (owner: string, name: string) => `${owner}/${name}`,
    search: "팩 찾기",
  },
  errors: {
    "account.exists": "이 이메일로 된 계정이 이미 있어요.",
    "account.last_admin": "사용 중인 마지막 관리자예요. 다른 관리자를 먼저 만들어 주세요.",
    "account.limit": "이 서버가 둘 수 있는 계정 수를 모두 채웠어요.",
    "account.busy": "지금 비밀번호를 만드는 요청이 많아요. 잠시 후 다시 해 주세요.",
    "grant.limit":
      "이 계정에 줄 수 있는 권한을 모두 채웠어요. 하나를 삭제하거나, 한 소유자의 팩을 한 번에 허용해 주세요.",
    "grant.invalid":
      "팩을 가리키는 주소가 아니에요. /local, /local/<소유자>, /local/<소유자>/<이름> 중 하나로 적어 주세요.",
    "token.limit": "이 서버가 둘 수 있는 토큰 수를 모두 채웠어요. 먼저 하나의 연결을 끊어 주세요.",
    "token.not_a_pack": "토큰은 /local, /local/<소유자>, /local/<소유자>/<이름>에만 쓸 수 있어요.",
    "publish.in_progress": "지금 이 팩에 다른 작업이 진행 중이에요. 끝난 뒤에 다시 해 주세요.",
    "publish.not_found": "그런 팩이나 그런 버전이 없어요.",
    "publish.busy": "서버가 다른 업로드를 처리하느라 바빠요. 잠시 후 다시 해 주세요.",
    "embeddings.unavailable":
      "이 서버는 팩을 다음에 읽을 때 색인해요. 지금 바로 색인하려면 의미 검색이 설정되어 있어야 해요.",
  },

  overview: {
    lead: "이 서버의 지금 모습이에요. 로그인하는 사람, 에이전트가 쓰는 토큰, 제공 중인 팩과 함께 살펴볼 것과 최근에 한 일을 보여 줘요.",
    tiles: "이 서버 한눈에 보기",
    people: {
      count: (value: number) => `${count(value)}명`,
      admins: (value: number) => `관리자 ${count(value)}명`,
      disabled: (value: number) => `사용 중지 ${count(value)}명`,
    },
    tokens: {
      count: (value: number) => `${count(value)}개`,
      publish: (value: number) => `게시 ${count(value)}개`,
      ending: (value: number) => `곧 만료 ${count(value)}개`,
      ended: (value: number) => `만료됨 ${count(value)}개`,
      none: "곧 만료되는 토큰 없음",
    },
    packs: {
      count: (value: number) => `${count(value)}개`,
      ready: (value: number) => `색인됨 ${count(value)}개`,
      indexing: (value: number) => `색인 중 ${count(value)}개`,
      failed: (value: number) => `실패 ${count(value)}개`,
    },
    attention: {
      title: "살펴볼 것",
      label: "살펴볼 것 목록",
      none: "지금 살펴볼 것이 없어요",
      noneBody:
        "비밀번호를 아직 정하지 않은 사람, 곧 만료되는 토큰, 색인하지 못한 팩이 생기면 여기에 보여 드려요.",
      waiting: (who: string) => `${who} 님이 아직 비밀번호를 정하지 않았어요`,
      added: (when: string) => `${when} 추가`,
      ending: (label: string) => `‘${label}’ 토큰이 곧 만료돼요`,
      ended: (label: string) => `‘${label}’ 토큰이 만료됐어요`,
      failed: (pack: string) => `${pack} 팩을 색인하지 못했어요`,
      code: (code: string) => `이유: ${code}`,
      view: "보기",
      viewLabel: (what: string) => `보기: ${what}`,
      notAll: (count: number) =>
        `종류마다 처음 ${count.toLocaleString("ko")}개만 보여 드려요. 전부는 각 메뉴에서 볼 수 있어요.`,
    },
    latest: {
      title: "최근 기록",
      all: "기록 전체 보기",
    },
  },

  people: {
    lead: "이 서버에 로그인하는 사람들이에요. 관리자는 여기의 모든 것을 관리하고 모든 팩을 다뤄요. 구성원은 허용받은 팩만 읽거나 게시해요.",
    add: "사람 추가",
    list: "이 서버의 사람",
    search: "이름이나 이메일로 찾기",
    filters: {
      label: "보기",
      all: "전체",
      admin: "관리자",
      member: "구성원",
      disabled: "사용 중지",
    },
    shown: (value: number) => `${count(value)}명을 보여 주고 있어요`,
    noMatch: {
      title: "맞는 사람이 없어요",
      body: "다른 이름이나 이메일로 찾거나, 전체를 보세요.",
      action: "전체 보기",
    },
    form: {
      title: "사람 추가",
      lead: "이메일과 내가 전달하는 일회용 비밀번호로 로그인한 뒤, 본인이 쓸 비밀번호를 정해요.",
      email: "이메일",
      emailHint: "로그인할 때 쓰는 이메일이에요. 나중에 바꿀 수 없어요.",
      name: "이름",
      nameHint: "선택 사항이에요. 이 페이지에 보이는 이름이에요.",
      role: "역할",
      roles: { admin: "관리자", member: "구성원" },
      roleHints: {
        admin: "이 페이지에서 사람, 토큰, 팩을 관리하고 모든 팩을 다뤄요.",
        member: "아래에서 허용한 팩만 다뤄요.",
      },
      reads: "다룰 수 있는 팩",
      readsHint:
        "이 서버의 팩에서 고르거나 주소를 직접 적으세요. 모든 팩은 /local, 한 소유자의 팩은 /local/<소유자>, 팩 하나는 /local/<소유자>/<이름>이에요.",
      typed: "또는 주소 직접 입력",
      may: "그 팩에서 할 수 있는 일",
      mays: { read: "읽기", publish: "읽기와 게시" },
      mayHints: {
        read: "이 팩들을 읽고, 이 사람이 에이전트에게 만들어 주는 토큰도 읽을 수 있어요.",
        publish:
          "이 팩들을 게시할 수도 있어요. 팩을 게시하는 사람이 그 팩을 읽는 에이전트가 받을 지시를 정해요.",
      },
      adminReadsAll: "관리자는 모든 팩을 다뤄요. 따로 고를 것이 없어요.",
      submit: "사람 추가하기",
      submitting: "추가하는 중…",
    },
    made: {
      title: (email: string) => `이제 ${email} 계정으로 로그인할 수 있어요`,
      body: "이 일회용 비밀번호를 전달해 주세요. 지금 한 번만 보이고 다시는 볼 수 없어요. 처음 로그인할 때 본인이 쓸 비밀번호를 정해요.",
      password: "일회용 비밀번호",
    },
    you: "나",
    noName: "이름 없음",
    state: {
      enabled: "사용 중",
      disabled: "사용 중지",
      waiting: "아직 비밀번호를 정하지 않음",
    },
    reads: {
      admin: "관리자라서 모든 팩",
      none: "아직 읽을 팩 없음",
    },
    publishes: "게시",
    manage: "관리",
    manageLabel: (who: string) => `${who} 관리`,
    panel: {
      added: (when: string) => `${when} 추가`,
      name: "이름",
      nameHint: "비워 두면 이름이 없어요.",
      saveName: "이름 저장",
      role: "역할",
      saveRole: "역할 바꾸기",
      lastAdmin:
        "사용 중인 마지막 관리자는 사용을 중지하거나 구성원으로 바꿀 수 없어요. 다른 관리자를 먼저 만들어 주세요.",
      grants: "다룰 수 있는 팩",
      grantsAdmin: "관리자는 모든 팩을 다뤄요. 여기서 허용한 팩은 구성원이 되면 다시 적용돼요.",
      noGrants: "아직 허용한 팩이 없어요.",
      remove: "삭제",
      removeLabel: (reach: string) => `${reach} 권한 삭제`,
      letPublish: "게시도 허용",
      letPublishLabel: (reach: string) => `${reach} 게시도 허용`,
      readOnly: "읽기만 허용",
      readOnlyLabel: (reach: string) => `${reach} 읽기만 허용`,
      giveMore: "팩 더 허용하기",
      give: "허용",
      access: "비밀번호와 사용",
      self: "내 비밀번호는 내 계정 페이지에서 바꿔요.",
      resetLead:
        "새 일회용 비밀번호가 지금 비밀번호를 대신하고, 모든 브라우저에서 로그아웃돼요. 새 비밀번호는 직접 전달해요.",
      disableLead: "모든 브라우저에서 로그아웃되고, 다시 사용하게 할 때까지 로그인할 수 없어요.",
      enableLead: "지금 가진 비밀번호로 다시 로그인할 수 있어요.",
    },
    reset: {
      action: "비밀번호 재설정",
      label: (who: string) => `${who}의 비밀번호 재설정`,
      title: (who: string) => `${who}의 비밀번호를 재설정할까요?`,
      body: "새 일회용 비밀번호가 만들어지고, 그 비밀번호를 직접 전달해야 해요. 지금 쓰는 비밀번호는 더 이상 쓸 수 없고, 로그인된 모든 브라우저에서 바로 로그아웃돼요.",
      confirm: "비밀번호 재설정",
      madeTitle: (who: string) => `${who}의 새 일회용 비밀번호`,
      madeBody:
        "이 비밀번호를 전달해 주세요. 지금 한 번만 보이고 다시는 볼 수 없어요. 다음에 로그인할 때 본인이 쓸 비밀번호를 정해요. 모든 브라우저에서 로그아웃됐어요.",
    },
    disable: {
      action: "사용 중지",
      label: (who: string) => `${who} 사용 중지`,
      title: (who: string) => `${who} 계정의 사용을 중지할까요?`,
      body: "모든 브라우저에서 바로 로그아웃되고, 계정을 다시 사용하게 할 때까지 로그인할 수 없어요. 계정의 정보는 지워지지 않아요.",
      confirm: "계정 사용 중지",
    },
    enable: {
      action: "다시 사용",
      label: (who: string) => `${who} 다시 사용`,
    },
    said: {
      made: (who: string) => `${who} 계정을 추가했어요.`,
      saved: (who: string) => `${who} 계정의 변경 사항을 저장했어요.`,
      disabled: (who: string) => `${who} 계정의 사용을 중지했어요.`,
      enabled: (who: string) => `${who} 계정을 다시 사용할 수 있어요.`,
    },
    none: {
      title: "아직 계정이 없어요",
      body: "이 서버에 로그인할 첫 번째 사람을 추가하세요.",
    },
  },

  tokens: {
    lead: "토큰이 있으면 아무도 로그인하지 않아도 에이전트가 이 서버의 팩을 읽거나 게시할 수 있어요. 토큰을 가진 사람은 누구나 토큰이 허용하는 일을 할 수 있으니 비밀번호처럼 전달하세요.",
    make: "토큰 만들기",
    list: "이 서버의 토큰",
    form: {
      title: "토큰 만들기",
      lead: "토큰은 한 번만 보여 드리고, 에이전트에게 전달할 줄도 함께 보여 드려요.",
      label: "이름표",
      labelHint: "어느 에이전트가 쓰는 토큰인지 적어 두면 이 목록과 기록에서 알아볼 수 있어요.",
      labelPlaceholder: "예: 핸드북 작성자",
      reach: "범위",
      reachHint:
        "필요한 만큼만 허용하세요. 팩 하나, 한 소유자의 팩, 모든 팩 중에서 고를 수 있어요.",
      typed: "다른 주소…",
      typedLabel: "주소",
      typedPlaceholder: "/local/<소유자>/<이름>",
      may: "할 수 있는 일",
      mays: { read: "읽기", publish: "게시" },
      mayHints: {
        read: "토큰으로 읽는 팩이라면, 범위 안의 팩을 읽어요.",
        publish:
          "범위 안의 팩을 게시하고 읽어요. 팩을 게시하는 사람이 그 팩을 읽는 에이전트가 받을 지시를 정해요.",
      },
      ends: "만료",
      lifetime: (days: number) => (days === 365 ? "1년 뒤" : `${days}일 뒤`),
      never: "만료 없음",
      submit: "토큰 만들기",
      submitting: "만드는 중…",
    },
    made: {
      title: "지금 토큰을 복사하세요",
      body: "지금 한 번만 보이고 다시는 볼 수 없어요. 토큰을 가진 사람은 토큰이 만료되거나 연결이 끊길 때까지 토큰이 허용하는 일을 할 수 있어요.",
      token: "토큰",
      give: "에이전트에게 건네기",
      publish: "게시하려면, 에이전트의 환경에서",
      publishHint: "이 줄의 폴더와 주소를 게시할 팩의 것으로 바꿔 주세요.",
      read: "읽으려면, MCP 클라이언트가 보내는 헤더",
      server: "팩의 MCP 서버",
    },
    mays: { read: "읽기", publish: "게시" },
    madeBy: (who: string) => `만든 사람 ${who}`,
    operator: "서버 관리자",
    unknown: "지금은 없는 계정",
    madeAt: (when: string) => `${when} 만듦`,
    lastUsed: (when: string) => `${when} 마지막 사용`,
    neverUsed: "사용한 적 없음",
    ends: (when: string) => `${when} 만료`,
    endedAt: (when: string) => `${when} 만료됨`,
    noEnd: "만료 없음",
    end: {
      action: "연결 끊기",
      label: (label: string) => `${label} 토큰 연결 끊기`,
      title: (label: string) => `"${label}" 토큰의 연결을 끊을까요?`,
      body: "이 토큰을 가진 에이전트는 다음 요청부터 거절돼요. 되돌릴 수 없으니, 다시 필요하면 새 토큰을 만드세요.",
      confirm: "연결 끊기",
    },
    said: {
      made: "토큰을 만들었어요.",
      ended: (label: string) => `${label} 토큰의 연결을 끊었어요.`,
    },
    none: {
      title: "토큰이 없어요",
      body: "로그인할 사람이 없는 에이전트를 위해 토큰을 만드세요.",
    },
    unavailable: {
      title: "이 서버는 토큰을 만들지 않아요",
      body: "이 서버의 팩은 토큰 없이 읽고 게시도 받지 않아서, 토큰이 열어 줄 것이 없어요.",
    },
  },

  packs: {
    lead: "이 서버의 팩이에요. 제공 중인 커밋, 언제 누가 게시했는지, 색인이 어디까지 되었는지 볼 수 있어요.",
    list: "이 서버의 팩",
    files: (files: number, bytes: string) => `파일 ${count(files)}개 · ${bytes}`,
    sizeTitle: "크기",
    commit: "커밋",
    noCommit: "아직 읽지 않음",
    unknown: "알 수 없음",
    notPublished: "여기서 게시하지 않음",
    by: {
      operator: "서버 관리자가 게시",
      token: (label: string) => `‘${label}’ 토큰으로 게시`,
      tokenOf: (label: string, who: string) => `${who} 님의 ‘${label}’ 토큰으로 게시`,
      account: (email: string) => `${email} 님이 게시`,
      unknown: "게시한 사람 알 수 없음",
    },
    published: (when: string) => `${when} 게시`,
    index: {
      title: "색인",
      pending: "대기 중",
      indexing: "색인 중",
      ready: "색인됨",
      failed: "실패",
      none: "색인 없음",
    },
    manage: "관리",
    manageLabel: (address: string) => `${address} 관리`,
    none: {
      title: "아직 팩이 없어요",
      body: "팩을 이 서버에 게시하거나 팩 폴더에 복사하면 여기에 나타나요.",
    },
    unavailable: {
      title: "이 서버에는 자체 팩이 없어요",
      body: "이 서버는 git 호스트의 저장소를 제공하고, 저장소는 그곳에서 관리해요.",
    },
    publications: {
      title: "게시 기록",
      lead: "게시, 되돌리기, 내리기를 모두 최신순으로 보여 줘요.",
      did: {
        publish: (pack: string) => `${pack} 팩을 게시했어요`,
        restore: (pack: string) => `${pack} 팩의 이전 버전을 되돌렸어요`,
        withdraw: (pack: string) => `${pack} 팩을 내렸어요`,
      },
      tried: {
        publish: (pack: string) => `${pack} 팩을 게시하려 했어요`,
        restore: (pack: string) => `${pack} 팩의 이전 버전을 되돌리려 했어요`,
        withdraw: (pack: string) => `${pack} 팩을 내리려 했어요`,
      },
      who: {
        operator: "서버 관리자가",
        token: (label: string) => `‘${label}’ 토큰이`,
        account: (email: string) => `${email} 님이`,
      },
      unchanged: "바뀐 것 없음",
      refused: "거부됨",
      because: (code: string) => `이유: ${code}`,
      commits: (before: string, after: string) => `${before} → ${after}`,
      more: "이전 기록 더 보기",
      none: {
        title: "아직 게시한 팩이 없어요",
        body: "게시, 되돌리기, 내리기를 할 때마다 여기에 남아요.",
      },
    },
    visibility: {
      title: "공개 범위",
      public: "공개",
      private: "비공개",
      state: { public: "공개", private: "비공개" },
      from: {
        pack: "이 팩에 정함",
        owner: (owner: string) => `${owner}의 모든 팩 설정을 따름`,
        installation: "서버 기본값을 따름",
      },
      lead: "공개 팩은 이 서버에 닿는 누구나 읽어요. 비공개 팩은 관리자, 이 팩을 허용받은 구성원, 이 팩에 닿는 토큰만 읽고, 그 밖의 사람에게는 없는 팩처럼 보여요.",
      choices: "이 팩을 읽는 사람",
      follow: {
        owner: (owner: string, state: string) => `${owner}의 설정 따르기 (지금 ${state})`,
        installation: (state: string) => `서버 기본값 따르기 (지금 ${state})`,
      },
      followHint: "위의 설정이 바뀌면 함께 바뀌어요.",
      publicHint: "이 서버에 닿는 누구나 로그인 없이 읽어요.",
      privateHint: "관리자, 이 팩을 허용받은 구성원, 이 팩에 닿는 토큰만 읽어요.",
      apply: "적용",
      applying: "적용하는 중…",
      confirm: {
        title: {
          public: (name: string) => `${name} 팩을 공개로 바꿀까요?`,
          private: (name: string) => `${name} 팩을 비공개로 바꿀까요?`,
          follow: (name: string, above: string) => `${name} 팩이 ${above}을 따르게 할까요?`,
        },
        above: {
          owner: (owner: string) => `${owner}의 설정`,
          installation: "서버 기본값",
        },
        becomesPrivate:
          "다음 요청부터 관리자, 이 팩을 허용받은 구성원, 이 팩에 닿는 토큰만 읽어요. 그 밖의 사람과 에이전트에게는 없는 팩처럼 보이고, 둘러보기와 검색에서도 빠져요.",
        becomesPublic:
          "다음 요청부터 이 서버에 닿는 누구나 로그인이나 토큰 없이 읽고, 둘러보기와 검색에도 나와요.",
        stays: (state: string) => `지금처럼 ${state}로 남아요. 읽는 사람은 바뀌지 않아요.`,
        follows: (above: string) => `앞으로는 ${above}을 따라요.`,
        action: { public: "공개로 바꾸기", private: "비공개로 바꾸기", follow: "따르게 하기" },
      },
      said: {
        public: (name: string) => `${name} 팩을 공개로 바꿨어요.`,
        private: (name: string) => `${name} 팩을 비공개로 바꿨어요.`,
        follow: (name: string, above: string) => `${name} 팩이 이제 ${above}을 따라요.`,
      },
      owners: {
        title: "소유자별 공개 범위",
        lead: (state: string) =>
          `한 소유자의 팩을 한꺼번에 공개하거나 비공개로 정해요. 따로 정한 팩은 그 설정을 지켜요. 정하지 않은 소유자의 팩은 서버 기본값(지금 ${state})을 따르고, 서버 기본값은 서버를 실행하는 곳에서 정해요.`,
        list: "이 서버 팩의 소유자",
        packs: (count: number) => `팩 ${count}개`,
        apart: (count: number) => `따로 정한 팩 ${count}개`,
        set: "이 소유자에게 정함",
        fromDefault: "서버 기본값을 따름",
        change: "바꾸기",
        changeLabel: (owner: string) => `${owner}의 공개 범위 바꾸기`,
        dialog: (owner: string) => `${owner}의 팩을 읽는 사람`,
        dialogLead: "따로 정한 팩은 그 설정을 지켜요.",
        choices: "이 소유자의 팩을 읽는 사람",
        follow: (state: string) => `서버 기본값 따르기 (지금 ${state})`,
        followHint: "서버 기본값이 바뀌면 함께 바뀌어요.",
        publicHint: "이 서버에 닿는 누구나 로그인 없이 읽어요.",
        privateHint: "관리자, 허용받은 구성원, 이 팩들에 닿는 토큰만 읽어요.",
        confirmTitle: {
          public: (owner: string) => `${owner}의 모든 팩을 공개로 바꿀까요?`,
          private: (owner: string) => `${owner}의 모든 팩을 비공개로 바꿀까요?`,
          follow: (owner: string) => `${owner}의 팩이 서버 기본값을 따르게 할까요?`,
        },
        becomesPrivate: (count: number) =>
          `따로 정하지 않은 팩 ${count}개는 다음 요청부터 관리자, 허용받은 구성원, 닿는 토큰만 읽어요. 그 밖의 사람과 에이전트에게는 없는 팩처럼 보여요.`,
        becomesPublic: (count: number) =>
          `따로 정하지 않은 팩 ${count}개는 다음 요청부터 이 서버에 닿는 누구나 로그인이나 토큰 없이 읽어요.`,
        unchanged:
          "지금 읽는 사람이 바뀌는 팩은 없어요. 앞으로 이 소유자에게 생기는 팩은 이 설정을 따라요.",
        kept: (count: number) => `따로 정한 팩 ${count}개는 그대로예요.`,
        said: {
          public: (owner: string) => `${owner}의 모든 팩을 공개로 바꿨어요.`,
          private: (owner: string) => `${owner}의 모든 팩을 비공개로 바꿨어요.`,
          follow: (owner: string) => `${owner}의 팩이 이제 서버 기본값을 따라요.`,
        },
      },
    },

    pack: {
      back: "모든 팩",
      openPage: "팩 페이지 열기",
      indexNow: "지금 색인",
      indexing: "요청하는 중…",
      queued: "요청했어요. 곧 워커가 읽어요.",
      alreadyQueued: "이미 읽기를 기다리고 있어요.",
      facts: "이 팩의 정보",
      lastPublished: "마지막 게시",
      versions: {
        title: "버전",
        lead: "지금 제공 중인 트리와 이전에 보관된 트리를 최신순으로 보여 줘요. 버전을 되돌리면 그 트리가 제공되고, 지금 트리는 대신 보관돼요.",
        current: "제공 중",
        restore: "되돌리기",
        restoreLabel: (when: string) => `${when}에 게시한 버전으로 되돌리기`,
        confirmTitle: (address: string) => `${address} 팩을 이 버전으로 되돌릴까요?`,
        confirmBody: (when: string) =>
          `읽는 사람은 다음 요청부터 ${when}에 게시한 트리를 받아요. 지금 제공 중인 트리는 보관되어 나중에 다시 되돌릴 수 있어요.`,
        confirm: "되돌리기",
        none: "보관된 이전 버전이 없어요.",
      },
      withdraw: {
        title: "팩 내리기",
        lead: "이 서버에서 팩을 내려요. 읽는 사람은 이 주소에서 아무것도 찾을 수 없고, 팩은 둘러보기 페이지에서 빠져요. 이전에 보관된 버전은 남아요.",
        action: "팩 내리기",
        confirmTitle: (address: string) => `${address} 팩을 내릴까요?`,
        confirmBody:
          "다음 요청부터 읽는 사람은 이 주소에서 아무것도 찾을 수 없고, 팩은 둘러보기 페이지에서 빠져요. 지금 제공 중인 트리는 버전으로 보관되지 않고 따로 치워져요. 이전에 보관된 버전은 남아 있어서, 하나를 되돌리면 팩을 다시 제공할 수 있어요.",
        confirm: "내리기",
      },
      said: {
        restored: "되돌렸어요. 다음 요청부터 이 버전이 제공돼요.",
        withdrawn: "내렸어요. 이제 이 주소에서는 아무것도 제공되지 않아요.",
      },
      notPublished: "이 서버에 게시된 팩이 아니라서, 여기서 되돌리거나 내릴 것이 없어요.",
      notFound: {
        title: "그런 팩이 없어요",
        body: "이 서버에는 이 주소의 팩이 없어요.",
      },
      record: "이 팩의 게시 기록",
    },
  },

  record: {
    lead: "이 서버에서 서버 관리자와 계정, 토큰이 한 일과 로그인, 거부된 요청을 최신순으로 보여 줘요.",
    filters: {
      label: "기록 걸러 보기",
      kind: "종류",
      kinds: {
        all: "전체",
        account: "사람과 로그인",
        grant: "팩 권한",
        pack_token: "토큰",
        pack: "팩",
        index: "색인",
        operator: "관리 API에서 거부된 요청",
      },
      who: "한 사람",
      find: "사람이나 토큰 찾기",
      everyone: "모두",
      operator: "서버 관리자",
      nobody: "알 수 없는 사용자",
      people: "사람",
      tokens: "토큰",
      from: "시작 날짜",
      to: "끝 날짜",
      clear: "조건 지우기",
      hint: "날짜 조건은 UTC 기준이고, 목록의 시각은 내 시간대로 보여 드려요.",
    },
    outcomes: { refused: "거부됨", failed: "실패" },
    actions: {
      "operator.refused": "관리 API에서 거부됨",
      "list_entry.added": "목록에 추가",
      "list_entry.removed": "목록에서 삭제",
      "purge.done": "저장소 데이터 삭제",
      "showcase_entry.written": "쇼케이스 항목 저장",
      "showcase_entry.removed": "쇼케이스 항목 삭제",
      "organization.written": "조직 저장",
      "organization.removed": "조직 삭제",
      "media.uploaded": "이미지나 영상 업로드",
      "media.removed": "이미지나 영상 삭제",
      "image.written": "주소의 이미지 설정",
      "image.removed": "주소의 이미지 삭제",
      "legal_document.written": "약관이나 정책 문서 저장",
      "legal_document.removed": "약관이나 정책 문서 삭제",
      "pack_token.made": "토큰 생성",
      "pack_token.ended": "토큰 연결 끊기",
      "pack.published": "팩 게시",
      "pack.restored": "팩 되돌리기",
      "pack.withdrawn": "팩 내리기",
      "pack.visibility_set": "공개 범위 설정",
      "account.signed_in": "로그인",
      "account.sign_in_refused": "로그인 거부",
      "account.password_changed": "비밀번호 설정",
      "account.made": "사람 추가",
      "account.changed": "계정 변경",
      "account.password_reset": "비밀번호 재설정",
      "account.disabled": "계정 사용 중지",
      "account.enabled": "계정 다시 사용",
      "grant.made": "팩 권한 허용",
      "grant.removed": "팩 권한 회수",
      "index.requested": "색인 요청",
      "vectors.imported": "벡터 가져오기",
      "operation.unnamed": "이름 없는 작업",
    },
    sentence,
    goneToken: (id: string) => `지금은 없는 토큰 · ${id}`,
    more: "이전 기록 더 보기",
    none: {
      title: "기록이 없어요",
      body: "아직 기록된 것이 없어요.",
      filtered: "이 조건에 맞는 기록이 없어요.",
    },
    unavailable: {
      title: "이 서버는 기록을 남기지 않아요",
      body: "여기서 하는 일이 이 서버에 기록되지 않아요.",
    },
  },
};
