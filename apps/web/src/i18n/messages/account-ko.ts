import type { accountEn } from "./account-en.js";

/** 목록에 적는 날짜. */
const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("ko", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

/** A time of today, in the reader's own time zone. */
const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString("ko", { hour: "numeric", minute: "2-digit" });

export const accountKo: typeof accountEn = {
  auth: {
    signIn: "로그인",
    continueWith: "GitHub로 계속하기",
    agreement: {
      both: "계속하면 {terms}과 {privacy}에 동의하게 됩니다.",
      terms: "계속하면 {terms}에 동의하게 됩니다.",
      privacy: "계속하면 {privacy}에 동의하게 됩니다.",
      termsName: "이용약관",
      privacyName: "개인정보 처리방침",
    },
    dialog: {
      title: "SkillCDN에 오신 걸 환영해요",
      lead: "로그인하고 모든 기능을 활용해 보세요.",
      close: "닫기",
    },
    accountSignedOut: "로그인하면 내 계정을 볼 수 있어요.",
    signOut: "로그아웃",
    menu: (login: string) => `${login} 계정 메뉴`,
    profile: "내 프로필",
    account: "내 계정",
    repositories: "비공개 저장소",
    apps: "연결된 앱",
    tokens: "토큰",
    manage: "서버 관리",
    privateSignedOut:
      "비공개 저장소인가요? GitHub로 로그인하면 접근 권한이 있는 저장소를 열 수 있어요.",
    privateSignedIn:
      "비공개 저장소는 SkillCDN GitHub 앱이 설치되어 있고 내 계정으로 볼 수 있을 때 열립니다.",
    privateManage: "내 저장소 보기",
    privatePack: {
      signedOut: "비공개 팩인가요? 로그인하면 내 계정으로 읽을 수 있는 팩을 열 수 있어요.",
      signedIn:
        "그런 팩이 없거나, 내 계정으로는 읽을 수 없는 팩이에요. 누가 어떤 팩을 읽을지는 관리자가 정해요.",
    },
    failures: {
      expired: {
        title: "로그인 시간이 지났어요",
        body: "처음부터 다시 시작해서 10분 안에 GitHub에서 마쳐 주세요.",
      },
      failed: {
        title: "로그인을 마치지 못했어요",
        body: "GitHub에서 로그인을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.",
      },
    },
    local: {
      email: "이메일",
      password: "비밀번호",
      submit: "로그인",
      submitting: "로그인하는 중…",
      help: "비밀번호를 잊었거나 아직 계정이 없나요? 이 서버의 관리자에게 문의해 주세요.",
      elsewhere: {
        body: (host: string) => `이 서버에는 ${host}에서 로그인할 수 있어요.`,
        open: (host: string) => `${host}에서 이 페이지 열기`,
      },
      choose: {
        title: "내 비밀번호 정하기",
        lead: "받은 비밀번호는 한 번만 쓸 수 있어요. 로그인을 마치려면 앞으로 쓸 비밀번호를 정해 주세요.",
        submit: "비밀번호 정하고 로그인하기",
        submitting: "비밀번호를 정하는 중…",
        back: "뒤로",
      },
      problems: {
        refused: "이메일 또는 비밀번호가 맞지 않아요.",
        limited: (minutes: number) =>
          `시도가 너무 많아요. ${Math.max(minutes, 1)}분 뒤에 다시 시도해 주세요.`,
        disabled: "사용이 중지된 계정이에요. 이 서버의 관리자에게 문의해 주세요.",
        busy: "지금 로그인하는 사람이 많아요. 잠시 후 다시 시도해 주세요.",
        failed: "로그인하지 못했어요. 잠시 후 다시 시도해 주세요.",
        expired: "그 비밀번호는 더 이상 쓸 수 없어요. 관리자에게 새 비밀번호를 요청해 주세요.",
      },
    },
    password: {
      next: "새 비밀번호",
      confirm: "새 비밀번호 확인",
      hint: (min: number) => `${min}자 이상이어야 하고, 이메일과 같으면 안 돼요.`,
      problems: {
        length: (min: number, max: number) => `비밀번호는 ${min}자에서 ${max}자 사이여야 해요.`,
        email: "이메일은 비밀번호로 쓸 수 없어요.",
        unchanged: "새 비밀번호가 지금 비밀번호와 같아요.",
        mismatch: "두 번 입력한 새 비밀번호가 서로 달라요.",
      },
    },
  },

  owner: {
    metaTitle: (login: string) => `${login} | SkillCDN`,
    metaDescription: (login: string) =>
      `${login}의 GitHub 공개 저장소와, 그 안에서 SkillCDN이 AI 에이전트에 제공하는 스킬입니다.`,
    kinds: { organization: "조직", user: "개인" },
    viewOnHost: "GitHub에서 보기",
    you: "내 프로필이에요",
    manage: "내 계정",
    publicCount: (count: number) => `공개 저장소 ${count.toLocaleString("ko")}개`,
    indexed: "스킬",
    indexedLead: "이미 색인된 저장소예요. 하나를 열어 내 AI에 연결해 보세요.",
    repositories: "공개 저장소",
    repositoriesAfterIndexed: "그 밖의 공개 저장소",
    repositoriesLead:
      "GitHub의 목록 그대로, 최근에 바뀐 순서예요. 열어 보면 스킬이 있는지 알 수 있어요.",
    fork: "포크",
    archived: "보관됨",
    stars: (count: number) => `스타 ${count.toLocaleString("ko")}개`,
    updated: (iso: string) => `${day(iso)} 업데이트`,
    more: "더 보기",
    empty: {
      title: "공개 저장소가 없어요",
      body: "이 계정은 아직 GitHub에 공개한 것이 없어요.",
    },
    notFound: {
      title: "계정을 찾을 수 없습니다",
      body: "GitHub에 그런 이름의 계정이 없습니다.",
    },
  },

  account: {
    metaTitle: "내 계정 | SkillCDN",
    title: "내 계정",
    navigation: "계정 메뉴",
    sections: {
      overview: "한눈에 보기",
      repositories: "비공개 저장소",
      apps: "연결된 앱",
      sessions: "로그인 세션",
      tokens: "토큰",
      "auto-connect": "자동 연결",
    },
    overview: {
      lead: "GitHub로 로그인되어 있어요. SkillCDN은 저장소를 읽어서 에이전트에게 제공하고, 이 로그인으로는 내가 어떤 저장소를 볼 수 있는지 확인해요. GitHub에서 받은 권한은 읽기뿐이라, 저장소나 계정의 어떤 것도 바꿀 수 없어요.",
      profile: "공개 프로필",
      profileBody: "누구에게나 보이는 내용이에요. GitHub의 내 공개 저장소와 그 안의 스킬입니다.",
      profileAction: "내 프로필 보기",
      repositoriesBody: "비공개 저장소를 내 AI 앱과 이 사이트에서 사용해 보세요.",
      repositoriesAction: "비공개 저장소 설정하기",
      appsBody: "내 이름으로 비공개 저장소를 읽도록 허용한 AI 앱이에요.",
      appsAction: "연결된 앱 보기",
      sessionsBody: "내 계정에 로그인된 브라우저와 지난 로그인 기록이에요.",
      sessionsAction: "로그인 세션 보기",
      tokensBody: "예약 작업이나 서버처럼 로그인할 수 없는 에이전트에 쓰는 토큰이에요.",
      tokensAction: "토큰 관리하기",
      autoConnectBody:
        "조직의 구성원이 각자 로그인하지 않아도 자기 AI 앱에서 비공개 저장소를 내 이름으로 읽게 해요.",
      autoConnectAction: "자동 연결 설정하기",
      signOutBody:
        "로그아웃하면 이 브라우저의 로그인만 끝나요. 연결한 앱은 연결을 끊기 전까지 계속 동작해요.",
      local: {
        lead: "이메일과 비밀번호로 로그인되어 있어요.",
        email: "이메일",
        name: "이름",
        noName: "이름 없음",
        role: "역할",
        roles: { admin: "관리자", member: "구성원" },
        roleBody: {
          admin: "이 서버의 모든 팩을 읽을 수 있어요.",
          member: "어떤 팩을 읽을 수 있는지는 이 서버의 관리자가 정해요.",
        },
        signOutBody: "로그아웃하면 이 브라우저의 로그인이 끝나요.",
      },
    },
    password: {
      title: "비밀번호",
      lead: "비밀번호를 바꾸면 다른 브라우저에서는 모두 로그아웃돼요.",
      current: "지금 비밀번호",
      submit: "비밀번호 바꾸기",
      submitting: "바꾸는 중…",
      wrong: "지금 비밀번호가 맞지 않아요.",
      done: (ended: number) =>
        ended === 0
          ? "비밀번호를 바꿨어요."
          : `비밀번호를 바꿨어요. 다른 브라우저 ${ended}곳에서 로그아웃됐어요.`,
    },
    repositories: {
      lead: "비공개 저장소는 GitHub에서 볼 수 있는 사람에게만 제공돼요. 저장소를 읽으려면 그 저장소에 SkillCDN GitHub 앱이 설치되어 있어야 해요.",
      steps: [
        "GitHub에서 저장소에 SkillCDN 앱을 추가하세요. 앱은 저장소를 읽기만 할 수 있어요.",
        "여기서 저장소를 여세요. 나와, GitHub에서 그 저장소를 볼 수 있는 사람만 들어올 수 있어요.",
        "저장소 페이지에서 AI 앱을 연결하세요. 앱이 내 이름으로 한 번 로그인해요.",
      ],
      install: "GitHub에서 저장소 추가하기",
      installHint: "GitHub가 어느 계정의 어떤 저장소인지 물어봐요. 마치면 여기로 돌아오세요.",
      refresh: "새로 고침",
      none: {
        title: "아직 저장소가 없어요",
        body: "내가 볼 수 있는 저장소에 GitHub 앱이 설치되면 여기에 나타나요.",
      },
      selection: { all: "모든 저장소", selected: "선택한 저장소" },
      manage: "GitHub에서 변경",
      private: "비공개",
      public: "공개",
      truncated: "앞부분만 표시했어요. 나머지는 주소로 직접 열 수 있어요.",
      moreInstallations: "앞의 계정만 표시했어요.",
    },
    apps: {
      lead: "이 앱들은 각각 비공개 주소 하나를 내 이름으로 읽을 수 있어요. 연결을 끊으면 그 앱은 바로 읽지 못해요.",
      none: {
        title: "연결된 앱이 없어요",
        body: "AI 앱이 내 비공개 저장소에 연결을 요청하고 내가 허용하면 여기에 나타나요.",
      },
      connected: (when: string) => `${when} 연결`,
      lastUsed: (when: string) => `${when} 마지막 사용`,
      neverUsed: "아직 사용한 적 없음",
      remove: "연결 끊기",
      removeLabel: (client: string, address: string) => `${address}에서 ${client} 연결 끊기`,
      removed: "연결을 끊었어요. 앱이 다시 연결을 요청해야 해요.",
    },
    sessions: {
      lead: (days: number) =>
        `내 계정에 로그인된 브라우저예요. 모르는 브라우저나 더 이상 쓰지 않는 브라우저는 로그아웃하세요. ${days}일 동안 쓰지 않은 세션은 자동으로 로그아웃돼요.`,
      endOthers: "다른 세션 모두 로그아웃",
      devices: { desktop: "데스크톱", phone: "휴대폰", tablet: "태블릿", unknown: "기기" },
      unknownBrowser: "알 수 없는 브라우저",
      current: "현재 세션",
      activeNow: "지금 사용 중",
      lastActive: (when: string) => `마지막 사용 ${when}`,
      signedIn: (when: string) => `${when} 로그인`,
      signedInWith: (when: string, host: string) => `${when} ${host}로 로그인`,
      signedInFrom: (place: string) => `로그인한 곳 ${place}`,
      hosts: { gh: "GitHub", local: "이메일과 비밀번호" },
      end: "로그아웃",
      endLabel: (name: string) => `${name} 로그아웃`,
      ended: "로그아웃했어요. 그 브라우저는 다시 로그인해야 해요.",
      endedOthers: "다른 세션을 모두 로그아웃했어요.",
      past: {
        title: "지난 로그인",
        kept: (days: number) => `지난 로그인은 ${days}일 동안 보관해요.`,
        none: "아직 지난 로그인이 없어요.",
        endedBy: {
          sign_out: (when: string, _days: number) => `${when} 로그아웃함`,
          ended: (when: string, _days: number) => `${when} 다른 세션에서 로그아웃함`,
          expired: (when: string, days: number) =>
            `${days}일 동안 쓰지 않아 ${when} 자동 로그아웃됨`,
          access: (when: string, _days: number) =>
            `GitHub 로그인이 더 이상 유효하지 않아 ${when} 로그아웃됨`,
        },
      },
    },
    tokens: {
      lead: "토큰이 있으면 예약 작업이나 서버처럼 로그인할 사람이 없는 에이전트도 비공개 저장소 하나를 내 이름으로 읽을 수 있어요. 토큰을 가진 사람은 누구나 그 저장소를 읽을 수 있으니 비밀번호처럼 보관하세요. 직접 쓰는 AI 앱에는 토큰이 필요 없어요. 앱이 로그인하니까요.",
      form: {
        title: "토큰 만들기",
        repository: "저장소",
        name: "이름",
        namePlaceholder: "내 에이전트",
        nameHint: "이름은 나만 볼 수 있어요. 토큰을 쓸 곳의 이름을 붙여 두세요.",
        expires: "만료",
        lifetime: (days: number) => (days === 365 ? "1년 뒤" : `${days}일 뒤`),
        never: "만료 없음",
        make: "토큰 만들기",
        making: "만드는 중…",
      },
      noRepositories: {
        title: "아직 비공개 저장소가 없어요",
        body: "토큰은 SkillCDN GitHub 앱이 설치된 비공개 저장소에 만들어요. 공개 저장소에는 토큰이 필요 없어요.",
        action: "비공개 저장소 설정하기",
      },
      made: {
        title: "지금 토큰을 복사하세요",
        body: "이번 한 번만 보여 드려요. 이 페이지도 다시 보여 줄 수 없으니, 잃어버렸다면 연결을 끊고 새로 만드세요.",
        token: "토큰",
        give: "에이전트에 넣기",
        giveBody: (repository: string) =>
          `에이전트는 저장소 주소에 연결하고 요청마다 토큰을 보내요. ${repository}의 모든 브랜치, 태그, 폴더를 읽을 수 있고 다른 것은 읽지 못해요.`,
        claudeCode: "Claude Code",
        codex: "Codex",
        command: "skillcdn 명령",
        commandHint:
          "명령이 토큰을 물어보고 화면에는 표시하지 않아요. 잡에서는 파이프로 넘기면 돼요.",
        other: "헤더",
        otherHint: "그 밖의 클라이언트는 이 주소에 연결하고, 요청마다 이 헤더를 보내면 돼요.",
        address: "주소",
        done: "복사했어요",
      },
      connect: {
        title: "에이전트가 직접 연결하게 하기",
        body: "skillcdn 명령은 이 페이지에서 토큰을 만들 필요가 없어요. 에이전트의 대화창에서 이렇게 말하세요:",
        quote: (origin: string, repository: string) =>
          `이 두 명령을 실행하고, 두 번째 명령이 보여 주는 주소와 코드를 알려 줘:\nnpm install -g @skillcdn/cli\nskillcdn login --url ${origin} ${repository}`,
        rest: "에이전트가 명령을 설치하고 연결을 요청해요. 그러면 주소와 코드를 보여 주는데, 그 주소를 열어 같은 코드인지 확인하고 승인하면 끝이에요.",
        copy: "이 메시지 복사하기",
        yourself:
          "에이전트가 없다면 두 명령을 직접 실행하세요. 두 번째 명령이 주소와 코드를 보여 줘요.",
        byHand: "명령이 보여 준 코드가 있나요?",
        enter: "코드 입력하기",
      },
      list: "내 토큰",
      none: {
        title: "토큰이 없어요",
        body: "만든 토큰이 여기에 나타나요. 비밀 값은 다시 보이지 않아요.",
      },
      madeAt: (when: string) => `${when} 만듦`,
      expiresAt: (when: string) => `${when} 만료`,
      noEnd: "만료 없음",
      lastUsed: (when: string) => `${when} 마지막 사용`,
      neverUsed: "아직 사용한 적 없음",
      remove: "연결 끊기",
      removeLabel: (label: string, address: string) => `${address}의 토큰 ${label} 연결 끊기`,
      removed: "연결을 끊었어요. 이 토큰은 더 이상 쓸 수 없어요.",
    },
    localTokens: {
      section: "에이전트용 토큰",
      overviewBody: "에이전트가 팩을 읽을 때 쓰는 토큰이에요. 허용된 곳에서는 게시할 때도 써요.",
      overviewAction: "토큰 관리하기",
      lead: "토큰이 있으면 에이전트가 이 서버의 팩을 읽고, 허용된 곳에서는 팩을 게시할 수도 있어요. 토큰은 관리자가 나에게 허용한 범위를 넘지 않고, 그 범위에서 허용된 일만 해요. 허용이 바뀌어 더 이상 그 범위에 들지 않으면 토큰은 바로 멈춰요. 토큰을 가진 사람은 누구나 쓸 수 있으니 비밀번호처럼 보관하세요.",
      unavailable: {
        title: "여기서는 토큰이 필요 없어요",
        body: "이 서버의 팩은 누구나 읽을 수 있고, 이 서버에는 게시하지 않아요. 그래서 에이전트에게 토큰이 필요 없어요.",
      },
      noGrants: {
        title: "아직 허용된 팩이 없어요",
        body: "토큰은 나에게 허용된 범위를 넘지 않는데, 아직 허용된 팩이 없어요. 이 서버의 관리자가 정해요.",
      },
      granted: "나에게 허용된 범위예요.",
      every: "모든 팩",
      grantRead: "읽기",
      grantPublish: "읽기와 게시",
      connect: {
        title: "에이전트가 직접 연결하게 하기",
        body: "에이전트의 대화창에서 이렇게 말하세요:",
        quote: (origin: string, reach: string) =>
          `이 두 명령을 실행하고, 두 번째 명령이 말하는 대로 해 줘:\nnpm install -g @skillcdn/cli\nskillcdn login --url ${origin} ${reach}`,
        publish: "게시도 하게 하려면 이렇게 말하세요:",
        copy: "이 메시지 복사하기",
        rest: "명령을 실행할 수 있는 에이전트는 나머지를 알아서 해요. 에이전트가 이 사이트의 주소와 코드를 보여 주면, 그 주소를 열어 같은 코드인지 확인하고 승인하세요.",
        byHand: "에이전트가 명령을 대신 실행하지 않는다면, 직접:",
        byHandPublish: "게시도 하려면 두 번째 줄 끝에 --publish를 붙이세요.",
      },
      form: {
        title: "토큰 만들기",
        address: "팩",
        addressHint:
          "허용된 범위 하나를 고르거나, 그 안의 팩 하나를 /local/<owner>/<name>처럼 적으세요.",
        may: "할 수 있는 일",
        read: "읽기",
        publish: "읽기와 게시",
        name: "이름",
        namePlaceholder: "내 에이전트",
        nameHint: "토큰을 쓸 곳의 이름을 붙이세요.",
        expires: "만료",
        make: "토큰 만들기",
        making: "만드는 중…",
      },
      made: {
        title: "지금 토큰을 복사하세요",
        body: "토큰은 이번 한 번만 보여요. 이 페이지를 포함해 누구도 다시 보여 줄 수 없어요. 잃어버렸다면 연결을 끊고 새로 만드세요.",
        token: "토큰",
        give: "에이전트에게 건네기",
        giveBody:
          "에이전트는 이 줄로 토큰을 보관해요. 명령은 토큰을 물어보고 화면에 표시하지 않아요. 예약 작업이라면 표준 입력으로 넘기면 돼요.",
        command: "skillcdn 명령",
        done: "복사했어요",
      },
      list: "내 토큰",
      none: {
        title: "토큰이 없어요",
        body: "내가 만든 토큰과, 내가 코드를 승인해서 명령이 받은 토큰이 비밀 값 없이 여기에 나와요.",
      },
      reads: "읽기",
      publishes: "게시",
      end: "연결 끊기",
      endLabel: (label: string, address: string) => `${address}에 쓰는 토큰 ${label} 연결 끊기`,
      ended: "연결을 끊었어요. 이 토큰은 더 이상 동작하지 않아요.",
    },
    autoConnect: {
      lead: "자동 연결을 켜면 조직의 구성원이 각자 로그인하지 않아도 자기 AI 앱에서 내 비공개 저장소 하나를 내 이름으로 읽을 수 있어요. 조직이 쓰는 발급자, 곧 앱 자체나 조직의 ID 공급자가 구성원이 누구인지 보증하고, 보증받은 사람은 그 저장소에서 내가 읽을 수 있는 것만 읽어요. 저장소의 GitHub 관리자만 허용할 수 있고, 구성원은 내가 관리자로 있는 동안에만 읽어요.",
      fromApp:
        "가장 빠른 방법은 앱의 설정에서 하는 거예요. 앱의 관리자가 연결을 고르고 내가 한 번 승인하면 끝나요. 여기서 같은 일을 직접 할 수도 있어요.",
      guide: "안내 읽기",
      form: {
        title: "저장소 허용하기",
        repository: "저장소",
        make: "추가",
        making: "추가하는 중…",
        hint: "꺼진 상태로 추가돼요. 발급자를 추가하고, 테넌트 ID를 묻는 곳에 넣은 뒤 켜세요.",
      },
      noRepositories: {
        title: "허용할 비공개 저장소가 없어요",
        body: "자동 연결은 SkillCDN GitHub 앱이 설치된 비공개 저장소 가운데 내가 GitHub에서 관리하고 아직 허용하지 않은 저장소에 설정해요. 공개 저장소에는 필요 없어요.",
        action: "비공개 저장소 설정하기",
      },
      list: "내 자동 연결",
      none: {
        title: "아직 허용한 저장소가 없어요",
        body: "허용한 저장소가 신뢰하는 발급자와 함께 여기에 나타나요.",
      },
      on: "켜짐",
      off: "꺼짐",
      turnOn: "켜기",
      turnOff: "끄기",
      turnOnHint:
        "내 이름으로 읽기 때문에, 켤 때 내가 아직 그 저장소의 관리자인지 GitHub에 확인해요.",
      tenant: "테넌트 ID",
      tenantHint:
        "앱이나 ID 공급자가 테넌트 ID를 물으면 이 값을 넣으세요. 그래야 보증이 이 저장소를 가리켜요.",
      issuers: "신뢰하는 발급자",
      noIssuers:
        "아직 발급자가 없어요. 앱의 설정 화면이 보여 주는 발급자 URL이나 조직 ID 공급자의 발급자 URL을 추가하세요.",
      issuer: "발급자 URL",
      issuerHint: "추가하기 전에 확인해요. 발급자의 디스커버리 문서와 키를 읽을 수 있어야 해요.",
      issuerTenant: "발급자에서 우리 조직의 테넌트 (선택)",
      issuerTenantHint:
        "여러 조직이 함께 쓰는 ID 공급자의 발급자일 때만 넣으세요. 공급자가 보증에 적는 우리 조직의 테넌트예요. 넣으면 다른 테넌트를 적거나 테넌트가 없는 보증은 거절하고, 비워 두면 테넌트를 적은 보증을 거절해요. 앱의 발급자 URL이나 우리 조직만 쓰는 발급자라면 비워 두세요. 바꾸려면 발급자를 삭제하고 다시 추가하세요.",
      issuerTenantShown: (tenant: string) => `테넌트 ${tenant}`,
      addIssuer: "발급자 추가",
      addingIssuer: "추가하는 중…",
      removeIssuer: "삭제",
      removeIssuerLabel: (issuer: string) => `${issuer} 신뢰 그만하기`,
      madeAt: (when: string) => `${when} 만듦`,
      lastUsed: (when: string) => `${when} 마지막 사용`,
      neverUsed: "아직 사용한 적 없음",
      remove: "삭제",
      removeLabel: (repository: string) => `${repository}의 자동 연결 삭제`,
      turnOnLabel: (repository: string) => `${repository}의 자동 연결 켜기`,
      turnOffLabel: (repository: string) => `${repository}의 자동 연결 끄기`,
      removed: "삭제했어요. 구성원은 더 이상 이 연결로 읽지 못해요.",
      changed: "바꿨어요.",
    },
  },

  clientPlace: {
    // From the largest to the smallest: the country, the region, the city.
    where: (parts: readonly string[]) => [...parts].reverse().join(" "),
    address: (address: string) => `IP ${address}`,
  },

  authorize: {
    metaTitle: "앱 허용 | SkillCDN",
    title: (client: string) => `${client} 앱에 이 저장소 읽기를 허용할까요?`,
    labels: { app: "앱", address: "읽는 주소", account: "로그인 계정" },
    what: "이 주소의 스킬과 문서를 내 이름으로 읽을 수 있어요. 아무것도 바꿀 수 없고, 내 다른 저장소는 읽지 못해요.",
    returns: (host: string) => `답과 함께 ${host} 주소로 돌아갑니다.`,
    loopback: "이 컴퓨터에 있는 앱이에요.",
    link: "답이 전달되는 링크:",
    selfNamed: "이름은 앱이 스스로 밝힌 것이에요. 실제로 권한을 받는 곳은 돌아가는 주소입니다.",
    selfDescribed:
      "이름과 페이지는 앱이 스스로 밝힌 것이에요. 실제로 권한을 받는 곳은 돌아가는 주소입니다.",
    refused: {
      title: (client: string) => `${client} 앱을 아직 연결할 수 없어요`,
      recheck: "다시 확인",
      back: "앱으로 돌아가기",
      backHint: (host: string) => `돌아가면 ${host}에는 허용되지 않았다는 것만 알려요.`,
    },
    notVisible: {
      title: "이 계정으로는 저장소를 열 수 없어요",
      body: "그런 저장소가 없거나, 이 계정으로는 GitHub에서 볼 수 없거나, SkillCDN GitHub 앱이 저장소에 설치되어 있지 않아요. 앱에는 아무것도 넘기지 않았어요.",
      fix: "앱에 넣은 주소를 확인하거나, 저장소를 볼 수 있는 계정으로 로그인하거나, GitHub에서 저장소에 SkillCDN 앱을 추가하세요. 방금 추가했다면 잠시 뒤에 다시 확인해 보세요.",
      install: "GitHub에서 저장소 추가하기",
    },
    unknown: {
      title: "지금은 GitHub에 확인할 수 없어요",
      body: "이 계정이 저장소를 열 수 있는지 확인하지 못해서 아직 허용할 것이 없어요. 잠시 뒤에 다시 확인해 주세요.",
    },
    setup: {
      title: (client: string) => `${client} 앱과 자동 연결을 설정할까요?`,
      what: "앱이 보내는 발급자의 조직 구성원이 로그인하지 않고도 앱에서 이 저장소를 내 이름으로 읽게 돼요. 내가 계정의 자동 연결에서 끄거나 삭제하기 전까지, 이 저장소에서 내가 읽을 수 있는 것만 읽어요.",
      replaces: "이 저장소의 자동 연결이 지금 신뢰하는 발급자는 앱이 보내는 발급자로 바뀌어요.",
    },
    publicRepository: {
      title: "공개 저장소예요",
      body: "누구나 자동 연결 없이 읽을 수 있어서 설정할 것이 없어요. 앱으로 돌아가 비공개 저장소에 연결하세요.",
    },
    allow: "허용",
    deny: "취소",
    working: "앱으로 돌아가는 중…",
    signIn: {
      title: (client: string) => `${client} 앱이 연결하려고 해요`,
      body: "계속하려면 GitHub로 로그인하세요. 앱에 무엇이든 넘기기 전에 먼저 물어봐요.",
    },
    notYou: "내 계정이 아닌가요? 로그아웃",
    errors: {
      invalid_client: {
        title: "어떤 앱인지 확인할 수 없어요",
        body: "여기로 보낸 앱을 이 사이트가 알지 못해요. 앱으로 돌아가 다시 연결해 주세요.",
      },
      invalid_redirect_uri: {
        title: "신뢰할 수 없는 요청이에요",
        body: "앱이 등록한 적 없는 곳으로 돌려보내 달라고 했어요. 넘긴 것은 없어요.",
      },
      invalid_request: {
        title: "사용할 수 없는 요청이에요",
        body: "앱이 보낸 요청을 이 사이트에서 처리할 수 없어요. 넘긴 것은 없어요. 앱으로 돌아가 다시 연결해 보세요. 계속 반복되면 앱을 만든 곳에 알려 주세요.",
      },
      expired: {
        title: "요청이 만료됐어요",
        body: "앱으로 돌아가 다시 연결해 주세요.",
      },
      missing: {
        title: "확인할 것이 없어요",
        body: "이 페이지는 AI 앱이 비공개 저장소에 연결할 때 열려요.",
      },
    },
  },

  connectCommand: {
    metaTitle: "명령 연결 | SkillCDN",
    enter: {
      title: "명령 연결하기",
      lead: "연결을 요청한 명령이 주소와 코드를 보여 줬을 거예요. 그 주소를 열거나, 여기에 코드를 입력하세요.",
      label: "코드",
      submit: "계속",
      invalid: "코드는 ABCD-EFGH처럼 영문자와 숫자 여덟 자예요.",
    },
    signIn: {
      title: "명령이 내 이름으로 연결하려고 해요",
      body: "무엇이 요청하는지 보려면 GitHub로 로그인하세요. 승인하기 전에는 아무것도 연결되지 않아요.",
    },
    // The command names itself in its own words, usually English, so the titles carry no particle.
    title: () => "이 명령을 내 이름으로 연결할까요?",
    labels: {
      agent: "명령",
      address: "읽는 저장소",
      code: "코드",
      account: "내 계정",
      asked: "요청 시각",
      from: "요청한 곳",
      program: "보낸 프로그램",
    },
    asked: (createdIso: string, expiresIso: string) =>
      `${time(createdIso)}, ${time(expiresIso)}까지 승인할 수 있어요`,
    compare:
      "명령이 보여 준 코드와 같을 때만 승인하세요. 누구나 연결을 요청할 수 있고, 이 페이지와 내 명령을 이어 주는 것은 코드뿐이에요.",
    sameAddress: "이 요청은 지금 이 브라우저와 같은 주소에서 왔어요.",
    otherAddress: {
      title: "이 요청은 이 브라우저와 다른 주소에서 왔어요",
      body: "원격 서버나 컨테이너처럼 다른 컴퓨터에서 내가 직접 명령을 실행했을 때만 승인하세요.",
    },
    what: "이 저장소의 스킬과 문서를 모든 브랜치, 태그, 폴더에서 내 이름으로 읽는 토큰을 받아요. 아무것도 바꿀 수 없고, 내 다른 저장소는 읽지 못해요.",
    selfNamed: "위의 명령 이름은 명령이 스스로 밝힌 것이에요.",
    form: {
      name: "이름",
      nameHint: "토큰 페이지에 이 이름으로 올라가요. 비워 두면 명령의 이름을 써요.",
      expires: "만료",
    },
    approve: "승인",
    deny: "내 명령이 아니에요",
    working: "답을 보내는 중…",
    refused: {
      title: () => "이 명령을 아직 연결할 수 없어요",
      recheck: "다시 확인",
    },
    notVisible: {
      title: "이 계정으로는 저장소를 열 수 없어요",
      body: "그런 저장소가 없거나, 이 계정으로는 GitHub에서 볼 수 없거나, SkillCDN GitHub 앱이 저장소에 설치되어 있지 않아요. 명령에는 아무것도 넘기지 않았어요.",
      fix: "명령에 넣은 주소를 확인하거나, 저장소를 볼 수 있는 계정으로 로그인하거나, GitHub에서 저장소에 SkillCDN 앱을 추가하세요. 방금 추가했다면 잠시 뒤에 다시 확인해 보세요.",
      install: "GitHub에서 저장소 추가하기",
    },
    unknown: {
      title: "지금은 GitHub에 확인할 수 없어요",
      body: "이 계정이 저장소를 열 수 있는지 확인하지 못해서 아직 승인할 것이 없어요. 잠시 뒤에 다시 확인해 주세요.",
    },
    approved: {
      title: () => "명령이 내 이름으로 연결됐어요",
      body: "명령이 토큰을 스스로 받아 가요. 복사할 것은 없어요. 이 페이지는 닫아도 돼요. 토큰은 다른 토큰과 함께 목록에 있고, 거기서 연결을 끊을 수 있어요.",
      tokens: "내 토큰",
    },
    local: {
      signIn:
        "무엇이 요청하는지 보려면 이메일과 비밀번호로 로그인하세요. 승인하기 전에는 아무것도 연결되지 않아요.",
      may: "요청한 일",
      read: "읽기",
      publish: "읽기와 게시",
      packs: {
        one: "이 팩",
        owner: "이 소유자의 모든 팩",
        every: "이 서버의 모든 팩",
      },
      what: {
        read: "이 팩들을 읽는 내 토큰을 받아요. 게시할 수는 없고, 다른 것은 읽지 못해요.",
        publish: "이 팩들을 읽고 게시하는 내 토큰을 받아요. 다른 곳에는 닿지 않아요.",
      },
      nameHint:
        "계정 페이지의 에이전트용 토큰에 이 이름으로 올라가고, 거기서 연결을 끊을 수 있어요. 비워 두면 명령의 이름을 써요.",
      notCovered: {
        title: "요청한 범위가 나에게 허용되어 있지 않아요",
        body: "나에게 허용된 범위 안에서만 승인할 수 있는데, 이 요청은 그보다 넓어요. 허용 범위는 이 서버의 관리자가 정해요. 명령에는 아무것도 넘기지 않았어요.",
      },
    },
    denied: {
      title: "아무것도 연결하지 않았어요",
      body: "이 코드는 더 쓸 수 없어요. 연결해야 할 명령이라면 다시 요청하게 하면 새 코드를 보여 줘요.",
    },
    public: {
      title: "공개 저장소예요",
      body: "누구나 토큰 없이 읽을 수 있고 명령도 마찬가지예요. 승인할 것이 없었고, 이 코드는 더 쓸 수 없어요.",
    },
    already: {
      title: "이미 승인했어요",
      body: "명령이 토큰을 받아 가는 중이에요. 받아 가지 않는다면 다시 연결을 요청하게 해서 새 코드를 받으세요.",
    },
    notFound: {
      title: "알 수 없는 코드예요",
      body: "거절했거나, 이미 썼거나, 15분이 지났거나, 잘못 입력했을 수 있어요. 명령에 다시 연결을 요청하게 해서 새 코드를 받거나, 코드를 다시 입력하세요.",
      again: "코드 입력하기",
    },
    notYou: "내 계정이 아닌가요? 로그아웃",
  },
};
