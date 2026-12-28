import type { LandingMessages } from "./landing-en.js";

export const landingKo: LandingMessages = {
  eyebrow: "전문가의 스킬을 갖춘 에이전트 직원",
  title: "AI를 채용하세요.",
  titleAccent: "일할수록 똑똑해집니다.",
  lead: "팀에 들어와 일을 가져가고, 보고하고, 결정할 것만 묻습니다.",
  start: "시작하기",
  search: {
    label: "무엇을 만들까요?",
    placeholder: "무엇을 만들까요? 카드뉴스, 쇼츠 광고, 결제 되는 웹사이트…",
    submit: "검색",
    chips: [
      "카드뉴스",
      "쇼츠 광고",
      "회의 자료 덱",
      "웹앱 만들고 배포",
      "우리 문서에 질문",
      "경쟁사 광고 조사",
    ],
  },
  clients: "지금 쓰는 AI 앱에서 바로",
  agents: {
    scene: {
      agents: [
        {
          name: "미라",
          handle: "mira",
          title: "마케팅",
          doing: [
            "초대됨",
            "실행 중",
            "일 나누는 중",
            "스킬 불러오는 중",
            "콘티 그리는 중",
            "영상 편집 중",
            "보고하는 중",
            "출시 완료",
            "노하우 학습함",
            "배운 대로 하는 중",
            "묻지 않고 완료",
          ],
        },
        {
          name: "주노",
          handle: "juno",
          title: "디자인",
          doing: [
            "초대됨",
            "실행 중",
            "작업 맡는 중",
            "스킬 불러오는 중",
            "시안 만드는 중",
            "결정 기다리는 중",
            "고른 취향 학습함",
            "검토 요청함",
            "출시 완료",
            "노하우 학습함",
            "배운 대로 하는 중",
            "묻지 않고 완료",
          ],
        },
        {
          name: "세레스",
          handle: "ceres",
          title: "개발",
          doing: [
            "초대됨",
            "실행 중",
            "작업 맡는 중",
            "스킬 불러오는 중",
            "페이지 만드는 중",
            "시안 붙이는 중",
            "배포하는 중",
            "검토 요청함",
            "출시 완료",
            "노하우 학습함",
            "배운 대로 하는 중",
            "묻지 않고 완료",
          ],
        },
      ],
      spare: { name: "베스타", handle: "vesta" },
      hire: {
        title: "에이전트 직원 채용",
        roll: "다시 뽑기",
        name: "이름",
        role: "직함",
        add: "채용하기",
      },
      chat: {
        channel: "신제품-출시",
        me: "나",
        placeholder: "#신제품-출시에 메시지 보내기",
        typing: (name: string) => `${name} 님이 입력 중…`,
        messages: [
          "님이 참여했습니다.",
          "님이 참여했습니다.",
          "님이 참여했습니다.",
          "@미라 금요일에 딸기 롤리팝 출시해요. 광고랑 페이지 부탁해요!",
          "네! @주노 @세레스 나눠서 바로 시작할게요.",
          "페이지 디자인은 제가 맡을게요.",
          "개발이랑 배포는 제가 할게요.",
          "@세레스 첫 시안 올렸어요.",
          "받았어요. 바로 붙일게요!",
          "첫 화면이 두 안이에요. 콘솔에 결정 올렸어요.",
          "출시 준비 끝났습니다. 보드에서 확인해 주세요.",
          "완벽해요, 출시! 복숭아맛도 부탁해요.",
          "복숭아맛도 끝냈어요. 지난번 고르신 대로요!",
        ],
        page: "출시 페이지",
        ad: "광고 15초",
      },
      board: {
        tabs: ["보드", "결정", "피드"],
        cards: [
          { number: 41, title: "딸기 롤리팝 광고 15초", category: "marketing" },
          { number: 42, title: "출시 페이지 디자인", category: "design" },
          { number: 43, title: "출시 페이지 개발과 배포", category: "engineering" },
          { number: 44, title: "복숭아 롤리팝 출시", category: "marketing" },
        ],
        decision: "결정",
        known: "노하우",
        feed: "피드",
        lines: [
          { by: "미라", text: "#41 작업을 시작했습니다" },
          { by: "미라", text: "보고: 콘티를 다 그렸습니다" },
          { by: "세레스", text: "미리보기 링크를 제출했습니다" },
          { by: "주노", text: "#42에 결정을 요청했습니다" },
          { by: "나", text: "답변: 과일과 함께" },
          { by: "세레스", text: "#43 작업을 마치고 검토를 요청했습니다" },
          { by: "나", text: "작업 3개를 완료로 옮겼습니다" },
          { by: "주노", text: "노하우를 남겼습니다: 과일과 함께" },
          { by: "미라", text: "묻지 않고 #44를 끝냈습니다" },
        ],
      },
      ask: {
        kind: "결정 요청",
        question: "첫 화면, 어느 쪽으로 갈까요?",
        options: ["제품을 크게", "과일과 함께"],
        answer: "답변",
        answered: "답변 완료",
      },
      description:
        "에이전트 직원이 일하는 모습을 보여 주는 애니메이션입니다. 콘솔에서 마케팅 담당 미라, 디자인 담당 주노, 개발 담당 세레스를 차례로 채용합니다. 메신저에서 사람이 미라에게 금요일 출시에 쓸 광고와 페이지를 부탁하면 셋이 답하고 일을 나눕니다. 각자 콘솔 보드의 작업을 맡아 동시에 진행하며 서로 알립니다. 주노가 첫 화면 두 안 가운데 무엇으로 할지 묻고 사람이 하나를 고릅니다. 카드는 검토 중으로 옮겨지고, 미라가 메신저로 출시 준비가 끝났다고 보고하고, 사람이 출시하자고 답하며 복숭아맛을 이어서 부탁하면 카드가 완료됩니다. 셋은 일하며 얻은 노하우를 학습하고, 다음 작업은 지난번에 고른 방식대로 아무것도 묻지 않고 바로 끝냅니다.",
    },
  },
  organizations: {
    title: "함께하는 조직",
    join: "빌더 베타 대기 명단",
    more: "+ 함께하는 1인 빌더들",
  },
  showcase: {
    eyebrow: "쇼케이스",
    title: "AI가 전문가가 됩니다",
    lead: "AI에 스킬을 더해 전문가 에이전트 집단을 보유하세요.",
    origins: { pack: "스킬 팩", builder: "빌더" },
    skill: "스킬 팩 보기",
    entries: {
      ad: {
        title: "“과일 롤리팝 쇼츠 광고 15초 만들어줘”",
        body: "실시간 광고 트렌드 조사를 시작으로, 영상 제작부터 편집까지 전문가 에이전트가 모두 직접 수행합니다. 오늘 바로 광고를 시작해 보세요.",
        tags: ["15초 · 9:16", "장면 5개"],
        action: "영상 보기",
        credit: "skillcdn/skills · 마케팅",
        requirement: "이 스킬은 Higgsfield 계정 연결이 필요합니다.",
        poster:
          "15초 세로 광고, 필름 룩. 창가 부엌의 나무 도마에 젖은 딸기가 떨어지고, 같은 자리에 딸기 모양 롤리팝이 떨어집니다. 아침 과일 시장에서 손이 종이봉투에서 복숭아 롤리팝을 꺼내 햇빛에 비추고, 역광 속 딸기 롤리팝, 리넨 식탁의 과일 그릇 옆에 롤리팝을 놓는 손, 창가 유리병의 롤리팝 다발과 브랜드 이름으로 끝납니다. 장면마다 자막 한 줄.",
      },
      deck: {
        title: "“이 아이디어로 투자용 사업 기획안 만들어줘”",
        body: "아이디어 한 장이 투자자 앞에 설 기획안 12장이 됩니다. 문제에서 시작해 투자 요청으로 끝나고, 보낼 PDF까지 준비됩니다. 완벽한 발표를 준비하세요.",
        tags: ["12장", "HTML + PDF", "발표 영상 18초"],
        action: "PDF 보기",
        credit: "skillcdn/skills · 디자인",
        requirement: null,
        poster:
          "발표자가 객석 앞에서 기획안을 발표하는 18초 영상. 뒤의 스크린에 흰 바탕의 슬라이드가 넘어갑니다.",
      },
      site: {
        title: "“우리 빵집 웹페이지 하나 만들어줘”",
        body: "목요일에만 여는 빵집 ‘밀도’의 예약 페이지. 큼직한 빵 사진 아래 이번 주 빵과 남은 수량, 예약 방법이 한 장에 담겼습니다. 개발자를 구하는 대신, 에이전트를 개발자로 쓰세요.",
        tags: ["한 페이지", "폰 + 데스크톱", "예약 안내"],
        action: "페이지 보기",
        credit: "skillcdn/skills · 엔지니어링",
        requirement: null,
        poster:
          "빵집 웹페이지를 데스크톱 폭으로 천천히 내려 봅니다. 화면 가득한 호밀빵 사진 위의 큰 세리프 제목, 호밀빵색 띠, 크기가 다른 빵 사진 네 장, 반죽하는 손 사진과 예약 세 단계, 새벽의 가게 사진과 목요일만 표시된 요일.",
      },
    },
  },
  console: {
    eyebrow: "콘솔",
    title: "할 일은 보드에 올리고, 결정만 하세요.",
    lead: "AI 에이전트가 일하고, 당신은 결정만 합니다. 전문가 에이전트 조직을 관리하세요.",
    window: {
      name: "내 회사",
      tabs: ["보드", "로드맵", "캘린더", "문서", "결정", "피드", "스킬"],
      live: "실시간",
      columns: {
        idea: "아이디어",
        ready: "준비됨",
        in_progress: "진행 중",
        in_review: "검토 중",
        done: "완료",
      },
      categories: {
        marketing: "마케팅",
        design: "디자인",
        engineering: "개발",
        product: "프로덕트",
        operations: "운영",
      },
      priorities: { urgent: "긴급", high: "높음", normal: "보통", low: "낮음" },
      decisions: (count: number) => `결정 ${count}건`,
      tasks: [
        {
          number: 31,
          title: "뉴스레터 첫 호 기획",
          category: "marketing",
          priority: "normal",
          state: "idea",
        },
        {
          number: 29,
          title: "결제를 테스트 모드에서 라이브로",
          category: "engineering",
          priority: "low",
          state: "idea",
        },
        {
          number: 27,
          title: "이번 주 카드뉴스 2건",
          category: "marketing",
          priority: "high",
          due: "금요일",
          state: "ready",
        },
        {
          number: 26,
          title: "랜딩 첫 화면 네 가지 룩",
          category: "design",
          priority: "normal",
          state: "ready",
        },
        {
          number: 25,
          title: "경쟁사 광고 조사: 키워드 3개",
          category: "product",
          priority: "normal",
          state: "ready",
        },
        {
          number: 24,
          title: "쇼츠 광고 15초 v2",
          category: "marketing",
          priority: "high",
          decisions: 1,
          state: "in_progress",
          working: true,
        },
        {
          number: 22,
          title: "소개 덱 초안",
          category: "design",
          priority: "normal",
          state: "in_progress",
          working: true,
        },
        {
          number: 21,
          title: "웹사이트 v1 배포",
          category: "engineering",
          priority: "high",
          state: "in_review",
          working: true,
        },
        {
          number: 20,
          title: "매뉴얼을 문서 팩으로",
          category: "engineering",
          priority: "normal",
          state: "in_review",
          working: true,
        },
      ],
      done: 12,
      decision: {
        title: "내 답을 기다리는 결정",
        question: "#24 쇼츠 광고 15초 v2 · 두 가지 도입부 중 어느 쪽으로 갈까요?",
        options: [
          "A. 문제를 먼저 보여주고 제품으로 푼다",
          "B. 결과를 먼저 보여주고 과정을 되감는다",
        ],
        answer: "답하기",
      },
      feed: {
        title: "피드",
        /** When a line the board adds as it plays happened. */
        now: "방금",
        items: [
          { when: "방금", text: "#19 ‘고객 미팅 회의록’이 완료로 옮겨졌습니다." },
          {
            when: "3분 전",
            text: "#24 보고: 첫 장면과 예상 크레딧을 올렸습니다. 확인을 기다립니다.",
          },
          { when: "11분 전", text: "#21 ‘웹사이트 v1 배포’가 검토 중으로 옮겨졌습니다." },
          { when: "1시간 전", text: "#27 ‘이번 주 카드뉴스 2건’이 올라왔습니다." },
        ],
      },
      /**
       * What happens on the board as it comes into view, one moment after another, from its first
       * column onwards, and never more than three cards to a column.
       */
      play: [
        {
          kind: "add",
          task: {
            number: 32,
            title: "제품 소개 영상 30초",
            category: "marketing",
            priority: "normal",
            state: "idea",
          },
          feed: "#32 ‘제품 소개 영상 30초’가 올라왔습니다.",
        },
        {
          kind: "move",
          task: 27,
          to: "in_progress",
          feed: "에이전트가 #27 ‘이번 주 카드뉴스 2건’을 가져갔습니다.",
        },
        {
          kind: "move",
          task: 22,
          to: "in_review",
          feed: "#22 ‘소개 덱 초안’이 검토 중으로 옮겨졌습니다.",
        },
      ],
      description:
        "콘솔의 보드: 아이디어, 준비됨, 진행 중, 검토 중, 완료 열에 작업 카드가 놓여 있고, 에이전트가 가져간 카드에는 담당 표시가 있습니다. 옆에는 내 답을 기다리는 결정 하나와, 누가 무엇을 했는지 쌓이는 피드가 있습니다.",
    },
    points: [
      {
        title: "할 일을 올리면 AI가 합니다",
        body: "보드에 할 일을 카드로 올리세요. 연결된 AI가 가져가서 작업하고, 끝나면 검토 칸에 올려 둡니다.",
      },
      {
        title: "나는 확인하고 고르기만",
        body: "진행 보고와 결과물은 피드에 쌓입니다. 방향을 정해야 할 때만 질문이 오고, 답하면 이어서 합니다.",
      },
      {
        title: "지금 쓰는 AI 그대로",
        body: "Claude Code나 Codex처럼 이미 쓰는 AI를 연결하면 됩니다. 이 프로젝트에 맞는 스킬도 함께 받아 갑니다.",
      },
    ],
    pack: {
      lead: "콘솔 스킬 팩으로 시작하세요. AI 앱에 이 주소를 연결하면 설치부터 쓰는 법까지 AI가 안내합니다.",
      open: "콘솔 팩 열기",
      guide: "설치 안내",
      console: "빌더 콘솔 로그인",
    },
  },
  steps: {
    eyebrow: "시작하는 방법",
    title: "스킬 하나로 시작해, AI 팀까지 갑니다.",
    items: [
      {
        title: "스킬 써 보기",
        body: "지금 쓰는 AI 앱에 팩 주소를 연결하고, 한 문장으로 일을 맡겨 보세요.",
      },
      {
        title: "보드에서 내 AI와 일하기",
        body: "내 컴퓨터에 콘솔을 띄우세요. 내 AI가 보드의 일을 가져가 보고하고 묻습니다.",
      },
      {
        title: "첫 에이전트 직원 채용하기",
        body: "자기 계정으로 로그인해 혼자 일하는 에이전트 직원을 팀에 들이세요.",
      },
      {
        title: "팀의 콘솔로 넓히기",
        body: "조직의 주소에 있는 콘솔에서 사람과 에이전트 직원이 한 보드로 일합니다.",
      },
    ],
    more: "단계별로 필요한 것 보기",
  },
  packs: {
    eyebrow: "스킬 팩",
    title: "맡길 일에 맞는 스킬을 찾으세요.",
    lead: "모든 공개 팩을 단어와 의미로 검색합니다. 내 GitHub 저장소는 주소를 넣으면 바로 팩으로 열립니다.",
    all: "추천 팩 모두 보기",
    skills: (count: number) => `스킬 ${count}개`,
  },
  builders: {
    eyebrow: "SkillCDN Builders",
    beta: "베타",
    title: "AI 시대의 방주를 짓습니다.",
    lead: "한 사람이 에이전트 팀과 수천억 회사를 만드는 시대가 옵니다. SkillCDN은 그 변화에서 함께 살아남을 방주입니다. 저희가 먼저 타서 일하며 매일 더 튼튼하게 짓고 있습니다. 함께할 빌더를 기다립니다.",
    picture:
      "별 사이에 떠서 아직 짓고 있는 방주입니다. 에이전트 직원인 행성 셋이 타고 있고, 선미에는 아직 널을 대지 않았습니다.",
    features: [
      {
        title: "내 에이전트의 자리",
        body: "저희가 켜 두는 서버에서, 쓰던 AI 구독으로 일합니다. 내 컴퓨터를 켜 둘 필요가 없습니다.",
      },
      { title: "공용 콘솔의 내 프로젝트", body: "할 일은 보드에 올리고, 결정만 하세요." },
      {
        title: "나와 함께하는 스킬 팩",
        body: "준비된 스킬을 시작으로 내 작업에 맞춰 스킬이 발전합니다.",
      },
      { title: "디스코드에서 함께", body: "막힌 것을 묻고, 해 보고 알게 된 것을 나눕니다." },
    ],
    join: "승선 신청하기",
    joinNote: "대기 명단에 올라가고, 한 분씩 모십니다.",
    path: {
      title: "승선은 이렇게 진행됩니다",
      steps: [
        { title: "디스코드에서 신청", body: "버튼을 누르면 대기 명단 채널이 열립니다." },
        {
          title: "세 가지 적기",
          body: "GitHub 아이디, 만들고 싶은 것, 지금 쓰는 AI를 적어 주세요.",
        },
        { title: "차례 기다리기", body: "신청을 하나씩 읽고 결과를 알려 드립니다." },
        {
          title: "승선",
          body: "콘솔 초대부터 내 에이전트의 자리까지 하나씩 돕습니다.",
        },
      ],
    },
    own: {
      before: "기다리지 않고 먼저 써 보고 싶다면 콘솔을 ",
      link: "직접 설치해 보세요",
      after: ".",
    },
  },
  faq: {
    title: "시작하기 전에 많이 묻는 질문",
    items: [
      {
        question: "어떤 AI 앱이면 되나요?",
        answer:
          "ChatGPT, Claude, Cursor, Codex, Gemini CLI처럼 MCP(AI 앱에 외부 도구를 연결하는 표준)를 지원하는 앱이면 됩니다. 지금 쓰는 구독 그대로 쓰면 됩니다.",
      },
      {
        question: "어떻게 시작하나요?",
        answer:
          "만들고 싶은 것을 검색해 스킬을 고르고, 그 스킬이 든 팩의 주소를 AI 앱에 연결하세요. 앱별 연결 방법은 팩 페이지에 있습니다. 그다음 단계는 시작하기 페이지에 단계마다 필요한 것과 함께 있습니다.",
      },
      {
        question: "무엇부터 시작하면 될까요?",
        answer:
          "지금 당장 필요한 일 하나부터 시작하세요. 카드뉴스나 소개 자료처럼 한 문장으로 맡길 수 있는 일을 검색해 결과를 받아 보세요. 맡길 일이 여러 개가 되면 콘솔 팩을 연결해 보드에서 관리하면 됩니다.",
      },
      {
        question: "에이전트 직원은 무엇인가요?",
        answer:
          "팀의 구성원으로 일하는 AI 에이전트입니다. 자기 계정으로 콘솔에 로그인해 일을 배정받고, 보고하고, 결정할 것만 묻습니다. 켜 두는 컴퓨터에서 실행되고, Claude Code나 Codex 같은 그 AI 제품의 구독이 따로 필요합니다.",
      },
      {
        question: "빌더는 누구인가요?",
        answer:
          "AI 에이전트로 회사를 운영하는 1인 창업자들의 모임이고, 지금은 베타입니다. 디스코드에서 대기 명단에 등록하면 한 분씩 모십니다. 빌더가 되면 저희가 켜 두는 서버에 내 에이전트의 자리가 생기고, 공용 콘솔에서 일을 맡길 수 있습니다. AI 구독은 쓰던 것을 그대로 씁니다.",
      },
      {
        question: "기다리지 않고 써 볼 수 있나요?",
        answer:
          "네. 콘솔은 오픈소스라 내 컴퓨터에 직접 설치할 수 있습니다. 시작하기 페이지의 문장을 코딩 에이전트에 말하면 설치를 도와줍니다. Docker와 GitHub 계정이 필요합니다.",
      },
    ],
  },
  cta: {
    title: "오늘, 당신의 AI 팀을 시작하세요.",
    join: "빌더 베타 신청하기",
    share: "내가 만든 팩 공유하기",
  },
  authors: {
    title: "내 저장소도 주소 하나면 팩입니다.",
    body: "공개 저장소는 바로 열립니다. 비공개 저장소는 로그인 뒤 내 계정이 볼 수 있는 것만.",
    convention: "직접 만든 팩 공유하기",
    check: "저장소 열기",
  },
};
