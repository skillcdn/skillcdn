import type { ManageMessages } from "./manage-en.js";

// 서버 관리 페이지(ADR-0175)의 한국어 문구. 이 페이지를 담은 번들 조각만 가져온다.

const dayTime = (iso: string): string =>
  new Date(iso).toLocaleString("ko", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("ko", { year: "numeric", month: "short", day: "numeric" });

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

export const manageKo: ManageMessages = {
  metaTitle: "서버 관리 | SkillCDN",
  title: "서버 관리",
  navigation: "서버 관리 메뉴",
  sections: { people: "사람", tokens: "토큰", packs: "팩", record: "기록" },
  dayTime,
  day,
  size,
  failed: "처리하지 못했어요",
  cancel: "취소",
  done: "완료",
  reach: {
    all: "모든 팩",
    owner: (owner: string) => `${owner}의 모든 팩`,
    pack: (owner: string, name: string) => `${owner}/${name}`,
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
    "token.limit": "이 서버가 둘 수 있는 토큰 수를 모두 채웠어요. 먼저 하나를 종료해 주세요.",
    "token.not_a_pack": "토큰은 /local, /local/<소유자>, /local/<소유자>/<이름>에만 쓸 수 있어요.",
    "publish.in_progress": "지금 이 팩에 다른 작업이 진행 중이에요. 끝난 뒤에 다시 해 주세요.",
    "publish.not_found": "그런 팩이나 그런 버전이 없어요.",
    "publish.busy": "서버가 다른 업로드를 처리하느라 바빠요. 잠시 후 다시 해 주세요.",
    "embeddings.unavailable": "지금은 서버가 색인을 요청할 수 없어요. 나중에 다시 해 주세요.",
  },

  people: {
    lead: "이 서버에 로그인하는 사람들이에요. 관리자는 이 페이지의 모든 것을 관리하고 모든 팩을 읽어요. 구성원은 허용받은 팩만 읽어요.",
    add: "사람 추가",
    form: {
      title: "사람 추가",
      email: "이메일",
      emailHint: "로그인할 때 쓰는 이메일이에요. 나중에 바꿀 수 없어요.",
      name: "이름",
      nameHint: "선택 사항이에요. 이 페이지에 보이는 이름이에요.",
      role: "역할",
      roles: { admin: "관리자", member: "구성원" },
      roleHints: {
        admin: "이 페이지에서 사람, 토큰, 팩을 관리하고 모든 팩을 읽어요.",
        member: "아래에서 허용한 팩만 읽어요.",
      },
      reads: "읽을 수 있는 팩",
      readsHint:
        "이 서버의 팩에서 고르거나 주소를 직접 적으세요. 모든 팩은 /local, 한 소유자의 팩은 /local/<소유자>, 팩 하나는 /local/<소유자>/<이름>이에요.",
      typed: "또는 주소 직접 입력",
      adminReadsAll: "관리자는 모든 팩을 읽어요. 따로 고를 것이 없어요.",
      submit: "사람 추가하기",
      submitting: "추가하는 중…",
    },
    made: {
      title: (email: string) => `이제 ${email} 계정으로 로그인할 수 있어요`,
      body: "이 일회용 비밀번호를 전달해 주세요. 지금 한 번만 보이고 다시는 볼 수 없어요. 처음 로그인할 때 본인이 쓸 비밀번호를 정해요.",
      password: "일회용 비밀번호",
    },
    table: { person: "사람", role: "역할", state: "상태", reads: "읽는 팩", actions: "작업" },
    you: "나",
    noName: "이름 없음",
    state: {
      enabled: "사용 중",
      disabled: "사용 중지",
      waiting: "아직 비밀번호를 정하지 않음",
    },
    reads: {
      admin: "관리자라서 모든 팩",
      none: "아직 없음",
    },
    self: "내 비밀번호는 내 계정 페이지에서 바꿔요.",
    lastAdmin:
      "사용 중인 마지막 관리자는 사용을 중지하거나 구성원으로 바꿀 수 없어요. 다른 관리자를 먼저 만들어 주세요.",
    change: {
      action: "변경",
      label: (who: string) => `${who} 변경`,
      title: (who: string) => `${who} 변경`,
      close: "닫기",
      name: "이름",
      nameHint: "비워 두면 이름이 없어요.",
      saveName: "이름 저장",
      role: "역할",
      saveRole: "역할 바꾸기",
      reads: "읽을 수 있는 팩",
      readsAdmin: "관리자는 모든 팩을 읽어요. 여기서 허용한 팩은 구성원이 되면 다시 적용돼요.",
      remove: "삭제",
      removeLabel: (reach: string) => `${reach} 읽기 권한 삭제`,
      give: "허용",
      choose: "팩 고르기",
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
      body: "위에서 첫 번째 사람을 추가하세요.",
    },
  },

  tokens: {
    lead: "토큰이 있으면 아무도 로그인하지 않아도 에이전트가 이 서버의 팩을 읽거나 게시할 수 있어요. 토큰을 가진 사람은 누구나 토큰이 허용하는 일을 할 수 있으니 비밀번호처럼 전달하세요.",
    form: {
      title: "토큰 만들기",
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
      lifetime: (days: number) => `${days}일 뒤`,
      never: "만료 없음",
      submit: "토큰 만들기",
      submitting: "만드는 중…",
    },
    made: {
      title: "지금 토큰을 복사하세요",
      body: "지금 한 번만 보이고 다시는 볼 수 없어요. 토큰을 가진 사람은 토큰이 만료되거나 종료될 때까지 토큰이 허용하는 일을 할 수 있어요.",
      token: "토큰",
      give: "에이전트에게 전달할 것",
      publish: "게시하려면, 에이전트의 환경에서",
      publishHint: "이 줄의 폴더와 주소를 게시할 팩의 것으로 바꿔 주세요.",
      read: "읽으려면, MCP 클라이언트가 보내는 헤더",
      server: "팩의 MCP 서버",
    },
    list: "이 서버의 토큰",
    table: {
      label: "이름표",
      reach: "범위",
      may: "할 수 있는 일",
      madeBy: "만든 사람",
      made: "만든 날",
      lastUsed: "마지막 사용",
      ends: "만료",
      actions: "작업",
    },
    madeBy: { operator: "운영자", unknown: "알 수 없는 계정" },
    neverUsed: "사용한 적 없음",
    noEnd: "만료 없음",
    end: {
      action: "종료",
      label: (label: string) => `${label} 토큰 종료`,
      title: (label: string) => `"${label}" 토큰을 종료할까요?`,
      body: "이 토큰을 가진 에이전트는 다음 요청부터 거절돼요. 되돌릴 수 없으니, 다시 필요하면 새 토큰을 만드세요.",
      confirm: "토큰 종료",
    },
    said: {
      made: "토큰을 만들었어요.",
      ended: (label: string) => `${label} 토큰을 종료했어요.`,
    },
    none: {
      title: "토큰이 없어요",
      body: "로그인할 사람이 없는 에이전트를 위해 위에서 토큰을 만드세요.",
    },
    unavailable: {
      title: "이 서버는 토큰을 만들지 않아요",
      body: "이 서버의 팩은 토큰 없이 읽고 게시도 받지 않아서, 토큰이 열어 줄 것이 없어요.",
    },
  },

  packs: {
    lead: "이 서버의 팩이에요. 제공 중인 커밋, 언제 누가 게시했는지, 색인이 어디까지 되었는지 볼 수 있어요.",
    table: {
      pack: "팩",
      commit: "커밋",
      files: "파일",
      published: "마지막 게시",
      index: "색인",
    },
    files: (files: number, bytes: string) => `파일 ${files}개, ${bytes}`,
    noCommit: "아직 읽지 않음",
    unknown: "알 수 없음",
    publishedBy: (when: string, who: string) => `${when}, ${who}`,
    notPublished: "여기서 게시하지 않음",
    by: {
      operator: "운영자",
      token: (label: string) => `${label} 토큰`,
      account: (email: string) => email,
    },
    index: {
      pending: "대기 중",
      indexing: "색인 중",
      ready: "색인됨",
      failed: "실패",
      none: "색인 없음",
    },
    truncated: "앞부분의 팩만 표시했어요.",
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
      table: {
        when: "시각",
        pack: "팩",
        what: "작업",
        by: "한 사람",
        from: "보낸 곳",
        result: "결과",
      },
      actions: { publish: "게시", restore: "되돌리기", withdraw: "내리기" },
      outcomes: {
        published: "게시됨",
        unchanged: "변경 없음",
        restored: "되돌림",
        withdrawn: "내림",
        refused: "거절됨",
      },
      refusedBecause: (code: string) => `거절됨: ${code}`,
      nowhere: "알 수 없음",
      more: "이전 기록 더 보기",
      none: {
        title: "아직 게시한 팩이 없어요",
        body: "게시, 되돌리기, 내리기를 할 때마다 여기에 남아요.",
      },
    },
    pack: {
      back: "모든 팩",
      openPage: "팩 페이지 열기",
      indexNow: "지금 색인",
      indexing: "요청하는 중…",
      queued: "요청했어요. 곧 워커가 읽어요.",
      alreadyQueued: "이미 읽기를 기다리고 있어요.",
      versions: {
        title: "버전",
        lead: "지금 제공 중인 트리와 이전에 보관된 트리를 최신순으로 보여 줘요. 버전을 되돌리면 그 트리가 제공되고, 지금 트리는 대신 보관돼요.",
        current: "제공 중",
        published: (when: string) => `${when} 게시`,
        restore: "되돌리기",
        restoreLabel: (when: string) => `${when}에 게시한 버전으로 되돌리기`,
        confirmTitle: (address: string) => `${address} 팩을 이 버전으로 되돌릴까요?`,
        confirmBody: (when: string) =>
          `읽는 사람은 다음 요청부터 ${when}에 게시한 트리를 받아요. 지금 제공 중인 트리는 보관되어 나중에 다시 되돌릴 수 있어요.`,
        confirm: "되돌리기",
        none: "보관된 이전 버전이 없어요.",
      },
      withdraw: {
        title: "내리기",
        lead: "이 서버에서 팩을 내려요. 읽는 사람은 이 주소에서 아무것도 찾을 수 없고, 팩은 둘러보기 페이지에서 빠져요.",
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
    lead: "이 서버에서 운영자, 관리자, 토큰이 한 일과 로그인, 거절된 요청을 최신순으로 보여 줘요.",
    filters: {
      what: "종류",
      kinds: {
        all: "전체",
        account: "사람과 로그인",
        grant: "읽을 팩 권한",
        pack_token: "토큰",
        pack: "팩",
        index: "색인",
        operator: "관리 API에서 거절된 요청",
      },
      from: "시작일",
      to: "종료일",
      show: "보기",
      clear: "초기화",
      hint: "날짜는 UTC 기준이에요.",
    },
    table: {
      when: "시각",
      who: "한 사람",
      what: "작업",
      on: "대상",
      from: "보낸 곳",
      outcome: "결과",
    },
    actors: {
      operator: "운영자",
      nobody: "알 수 없음",
      token: (label: string) => `${label} 토큰`,
      account: (label: string) => label,
    },
    outcomes: { done: "완료", refused: "거절됨", failed: "실패" },
    actions: {
      "operator.refused": "관리 API에서 거절됨",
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
      "pack_token.ended": "토큰 종료",
      "pack.restored": "팩 되돌리기",
      "pack.withdrawn": "팩 내리기",
      "account.signed_in": "로그인",
      "account.sign_in_refused": "로그인 거절",
      "account.password_changed": "비밀번호 설정",
      "account.made": "사람 추가",
      "account.changed": "계정 변경",
      "account.password_reset": "비밀번호 재설정",
      "account.disabled": "계정 사용 중지",
      "account.enabled": "계정 다시 사용",
      "grant.made": "읽을 팩 허용",
      "grant.removed": "읽을 팩 회수",
      "index.requested": "색인 요청",
      "vectors.imported": "벡터 가져오기",
      "operation.unnamed": "이름 없는 작업",
    },
    nowhere: "알 수 없음",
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
