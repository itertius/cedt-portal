// Synthetic Talent Journey API responses (shapes from docs/discovery/phase4-findings.md).
// No real people, IDs or tokens: student ID 6900000000, made-up topics and organizations.

export const talentSession = {
  accessToken: "fixture-bearer-not-real",
  accessTokenExpires: "2026-12-31T00:00:00.000Z",
  expires: "2026-12-31T00:00:00.000Z",
  user: {
    id: 9001,
    role: "student",
    name: "Test Student",
    studentId: "6900000000",
    profilePictureUrl: "https://example.com/avatar.png",
    isFromIdp: true,
  },
};

export const talentSemesters = {
  success: true,
  data: [
    { id: 11, year: 2569, sequence: 1 },
    { id: 12, year: 2569, sequence: 2 },
  ],
};

const request = (id: number, step: number, score: number | null, topic: string) => ({
  id,
  semester: { id: 12, year: 2569, sequence: 2 },
  scoreRequestCategory: { id: 1, topic: "Volunteering" },
  scoreRequestSubCategory: { id: 2, topic: "Campus event", score: 3, unit: "hour" },
  topic,
  organization: "Example Society",
  description: "PRIVATE description text",
  startDate: "2026-11-01",
  endDate: "2026-11-02",
  location: "PRIVATE location",
  evidenceFiles: [{ url: "https://example.com/PRIVATE-evidence.pdf" }],
  step,
  score,
  includeRequester: true,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-03T00:00:00.000Z",
});

export const talentScoreRequests = {
  success: true,
  message: "ok",
  total: 6,
  pagination: { pageNum: 1, pageLimit: 100 },
  data: [
    request(101, 0, 50, "Cancelled event"),
    request(102, 1, 2, "Draft event"),
    request(103, 2, 3, "Reviewing event"),
    request(104, 3, 4, "Second review event"),
    request(105, 4, 8, "Done event"),
    request(106, 4, 4, "Another done event"),
  ],
};
