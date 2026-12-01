// Defaults, platform metadata and the built-in prompt library.
(() => {
  const CS = (globalThis.CS = globalThis.CS || {});

  CS.PLATFORMS = {
    chatgpt: { name: 'ChatGPT', color: '#10a37f', newChatUrl: 'https://chatgpt.com/' },
    claude: { name: 'Claude', color: '#d97757', newChatUrl: 'https://claude.ai/new' },
    gemini: { name: 'Gemini', color: '#4b8bf5', newChatUrl: 'https://gemini.google.com/app' },
    grok: { name: 'Grok', color: '#8b8b8b', newChatUrl: 'https://grok.com/' },
  };

  CS.ACCENTS = ['#7c5cff', '#10a37f', '#e5484d', '#f59e0b', '#0ea5e9', '#ec4899', '#22c55e', '#64748b'];
  CS.FOLDER_COLORS = ['#7c5cff', '#0ea5e9', '#10a37f', '#f59e0b', '#e5484d', '#ec4899', '#64748b', '#a3a3a3'];
  CS.BOOKMARK_COLORS = ['#f59e0b', '#e5484d', '#10a37f', '#0ea5e9', '#7c5cff'];

  CS.DEFAULTS = {
    folders: [], // {id, name, color, parentId, collapsed, createdAt}
    chats: {}, // key "platform:id" -> {key, platform, title, url, folderId, tags[], autoTags[], pinned, updatedAt, createdAt}
    prompts: [
      {
        id: 'p-welcome-1',
        title: 'Explain like I am new',
        body: 'Explain {{topic}} to someone with no background in it. Use one analogy, then a short example.',
        tags: ['learning'],
        createdAt: 0,
      },
      {
        id: 'p-welcome-2',
        title: 'Code review',
        body: 'Review this {{language:JavaScript}} code for bugs, edge cases and readability. List issues by severity, then show a corrected version.\n\n',
        tags: ['coding'],
        createdAt: 0,
      },
    ],
    chains: [
      {
        id: 'c-welcome-1',
        title: 'Draft, critique, improve',
        steps: [
          'Write a first draft about: {{subject}}',
          'Critique the draft above. List its five biggest weaknesses.',
          'Rewrite the draft, fixing every weakness you listed.',
        ],
        createdAt: 0,
      },
    ],
    bookmarks: [], // {id, chatKey, platform, title, url, role, text, msgIndex, color, note, createdAt}
    tagRules: [
      { id: 'r-coding', tag: 'coding', keywords: ['code', 'function', 'javascript', 'python', 'bug', 'error', 'api', 'sql', 'css', 'regex', 'typescript', 'compile', 'react'] },
      { id: 'r-writing', tag: 'writing', keywords: ['essay', 'rewrite', 'blog', 'email', 'draft', 'tone', 'paragraph', 'story', 'copy', 'headline', 'proofread'] },
      { id: 'r-research', tag: 'research', keywords: ['research', 'sources', 'study', 'compare', 'history', 'analysis', 'evidence', 'paper', 'summarize'] },
      { id: 'r-math', tag: 'math & science', keywords: ['equation', 'calculate', 'probability', 'theorem', 'integral', 'physics', 'chemistry', 'statistics', 'derivative', 'formula'] },
      { id: 'r-business', tag: 'business', keywords: ['marketing', 'sales', 'pricing', 'startup', 'revenue', 'customer', 'strategy', 'invoice', 'client', 'proposal'] },
    ],
    settings: {
      platforms: { chatgpt: true, claude: true, gemini: true, grok: true },
      accent: '#7c5cff',
      launcher: true,
      wordCounter: true,
      contextMeter: true,
      sound: true,
      soundType: 'chime',
      smartTags: true,
      indexChats: true,
      voice: '',
      speechRate: 1,
      mentionMaxChars: 6000,
      handoffMaxChars: 12000,
      contextWindows: { chatgpt: 128000, claude: 200000, gemini: 1000000, grok: 128000 },
    },
    stats: { days: {} }, // "YYYY-MM-DD" -> {prompts, replies, platforms:{}}
  };

  CS.LIBRARY = [
    { cat: 'Writing', title: 'Tighten my text', body: 'Edit the text below for clarity and brevity. Keep my voice. Return the edited text, then a bullet list of the main changes.\n\n{{text}}' },
    { cat: 'Writing', title: 'Cold email', body: 'Write a cold email to {{recipient}} about {{offer}}. Under 120 words, one clear ask, no buzzwords. Give two subject line options.' },
    { cat: 'Writing', title: 'Outline first', body: 'Before writing anything, give me a detailed outline for a {{format:blog post}} on {{topic}} aimed at {{audience}}. Wait for my approval.' },
    { cat: 'Coding', title: 'Debug this error', body: 'I get this error:\n\n{{error}}\n\nHere is the relevant code:\n\n{{code}}\n\nExplain the root cause, then give the minimal fix.' },
    { cat: 'Coding', title: 'Write tests', body: 'Write unit tests for the following {{language}} code using {{framework}}. Cover normal cases, edge cases and failure modes.\n\n{{code}}' },
    { cat: 'Coding', title: 'Explain a codebase file', body: 'Explain what this file does, its main functions and how data flows through it. Flag anything risky.\n\n{{code}}' },
    { cat: 'Coding', title: 'Regex builder', body: 'Write a regular expression that matches {{what}}. Explain each part and give 3 matching and 3 non-matching examples.' },
    { cat: 'Research', title: 'Compare options', body: 'Compare {{options}} for {{use_case}}. Use a table with cost, strengths, weaknesses and best fit. End with a recommendation.' },
    { cat: 'Research', title: 'Steelman both sides', body: 'Give the strongest argument for and against: {{claim}}. Then say which evidence would change the conclusion.' },
    { cat: 'Research', title: 'Summarize for decision', body: 'Summarize the text below in 5 bullets for someone who must make a decision today. Then list open questions.\n\n{{text}}' },
    { cat: 'Business', title: 'Client proposal', body: 'Draft a project proposal for {{client}}: scope, deliverables, timeline, price of {{price}}, and terms. Keep it to one page.' },
    { cat: 'Business', title: 'Pricing sanity check', body: 'I plan to charge {{price}} for {{service}}. Challenge this price: market comparisons, value-based angle, and risks of going higher or lower.' },
    { cat: 'Business', title: 'Meeting notes to actions', body: 'Turn these meeting notes into a list of decisions, action items (owner, due date) and open questions.\n\n{{notes}}' },
    { cat: 'Marketing', title: 'Landing page copy', body: 'Write landing page copy for {{product}} targeting {{audience}}: headline, subhead, 3 benefits, social proof placeholder, CTA.' },
    { cat: 'Marketing', title: 'Content calendar', body: 'Create a 4-week content calendar for {{brand}} on {{channels}}. Include post idea, format and goal for each item.' },
    { cat: 'Learning', title: 'Quiz me', body: 'Quiz me on {{topic}} one question at a time. Wait for my answer, grade it, explain, then ask the next one. Start easy.' },
    { cat: 'Learning', title: 'Study plan', body: 'Build a {{weeks:4}}-week study plan to learn {{skill}} with {{hours}} hours a week. Include resources and weekly milestones.' },
    { cat: 'Productivity', title: 'Prioritize my tasks', body: 'Here are my tasks:\n\n{{tasks}}\n\nSort them with an Eisenhower matrix and suggest an order for today.' },
    { cat: 'Productivity', title: 'Decision matrix', body: 'Help me decide between {{options}}. Ask me up to 5 questions first, then build a weighted decision matrix.' },
    { cat: 'Data', title: 'Explain this data', body: 'Here is some data:\n\n{{data}}\n\nDescribe the key patterns, outliers and three questions worth investigating.' },
    { cat: 'Data', title: 'SQL from English', body: 'Given these tables:\n\n{{schema}}\n\nWrite a SQL query that {{goal}}. Explain it briefly.' },
    { cat: 'Design', title: 'UX critique', body: 'Critique this UI/flow description for usability issues, ranked by impact, with a concrete fix for each:\n\n{{description}}' },
  ];
})();
