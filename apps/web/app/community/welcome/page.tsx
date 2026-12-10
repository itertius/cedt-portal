import { redirect } from "next/navigation";
import { Nav } from "@/components/nav";
import { getProfile } from "@/lib/community/access";
import { currentViewer } from "@/lib/community/http";
import { WelcomeForm } from "./welcome-form";

export const dynamic = "force-dynamic";

// The owner-approved community rules (docs/discovery). Keep the English and Thai in step.
const RULES_EN = [
  ["Be kind.", "No harassment, threats, hate or bullying."],
  [
    "Protect privacy.",
    "Never post anyone's student ID, email, phone, photo or real name without their consent, including your own ID.",
  ],
  [
    "Be yourself, but not someone else.",
    "Pick a display name that doesn't impersonate another student, staff member or the hub team.",
  ],
  [
    "Academic honesty.",
    "Discuss ideas, but don't share graded answers, exam content or assignment solutions that Chula rules forbid.",
  ],
  ["No spam, ads or scams.", "No phishing links."],
  [
    "Report, don't retaliate.",
    "Content reported by 3 people is hidden until a moderator reviews it. False reports are misuse.",
  ],
  [
    "One account per student.",
    "Breaking the rules can lead to removal of content or a ban. Bans apply to the person, not to one login.",
  ],
  [
    "Your identity.",
    "Other students see only your display name. The hub team can link a display name to an account only for safety or legal reasons.",
  ],
];

const RULES_TH = [
  ["สุภาพต่อกัน", "ห้ามคุกคาม ข่มขู่ ใช้ถ้อยคำเกลียดชัง หรือกลั่นแกล้ง"],
  [
    "เคารพความเป็นส่วนตัว",
    "ห้ามโพสต์รหัสนิสิต อีเมล เบอร์โทร รูปภาพ หรือชื่อจริงของผู้อื่นโดยไม่ได้รับอนุญาต รวมถึงรหัสนิสิตของตัวเอง",
  ],
  ["ห้ามแอบอ้าง", "ตั้งชื่อที่แสดงโดยไม่เลียนแบบนิสิต อาจารย์ เจ้าหน้าที่ หรือทีมผู้ดูแล"],
  ["ซื่อสัตย์ทางวิชาการ", "แลกเปลี่ยนความคิดได้ แต่ห้ามแชร์คำตอบงานที่มีคะแนน ข้อสอบ หรือเฉลยที่ขัดระเบียบจุฬาฯ"],
  ["ห้ามสแปม โฆษณา หรือหลอกลวง", "ห้ามแชร์ลิงก์ฟิชชิง"],
  [
    "รายงานแทนการตอบโต้",
    "โพสต์ที่ถูกรายงานครบ 3 คนจะถูกซ่อนจนกว่าผู้ดูแลจะตรวจสอบ การรายงานเท็จถือเป็นการใช้งานผิดวัตถุประสงค์",
  ],
  [
    "นิสิตหนึ่งคน หนึ่งบัญชี",
    "การทำผิดกติกาอาจทำให้เนื้อหาถูกลบหรือถูกระงับการใช้งาน การระงับมีผลกับตัวบุคคล ไม่ใช่เฉพาะบัญชีเดียว",
  ],
  [
    "ตัวตนของคุณ",
    "นิสิตคนอื่นเห็นเพียงชื่อที่แสดง ทีมผู้ดูแลจะเชื่อมชื่อที่แสดงกับบัญชีจริงเฉพาะกรณีความปลอดภัยหรือกฎหมายเท่านั้น",
  ],
];

const Rules = ({ rules, lang }: { rules: string[][]; lang: string }) => (
  <ol lang={lang}>
    {rules.map(([title, text]) => (
      <li key={title}>
        <strong>{title}</strong> {text}
      </li>
    ))}
  </ol>
);

export default async function WelcomePage() {
  const viewer = await currentViewer();
  if (!viewer) redirect("/login");
  if (await getProfile(viewer.userId)) redirect("/community");

  return (
    <main className="shell wide">
      <Nav active="/community" />
      <header className="cal-header">
        <h1>Welcome to Community</h1>
      </header>
      <section className="card" aria-labelledby="rules-h">
        <h2 id="rules-h">Community rules</h2>
        <Rules rules={RULES_EN} lang="en" />
        <p className="muted small">This is a student project, not an official Chula service.</p>
        <h2 lang="th">กติกาชุมชน</h2>
        <Rules rules={RULES_TH} lang="th" />
        <p className="muted small" lang="th">
          โครงการนี้จัดทำโดยนิสิต ไม่ใช่บริการทางการของจุฬาฯ
        </p>
      </section>
      <section className="card">
        <WelcomeForm />
      </section>
    </main>
  );
}
