import Image from "next/image";
import Link from "next/link";

// Public landing page — the website links here ("Student Login / Teacher Login").
export default function Home() {
  return (
    <main className="min-h-screen bg-gradient-to-b from-emerald-950 via-emerald-900 to-emerald-800 text-white">
      <div className="mx-auto flex min-h-screen max-w-5xl flex-col items-center justify-center px-6 py-16 text-center">
        <Image
          src="/logo.jpg"
          alt="QuranHub — Online Quran Academy"
          width={120}
          height={120}
          className="rounded-full border-4 border-gold-400 shadow-xl"
          priority
        />
        <h1 className="mt-6 text-4xl font-bold sm:text-5xl">QuranHub Portal</h1>
        <p className="mt-3 max-w-xl text-lg text-emerald-100">
          Student &amp; Teacher Portal — progress, attendance, live classroom and
          monthly reports for QuranHub Online Quran Academy families.
        </p>

        <div className="mt-10 flex flex-col gap-3 sm:flex-row">
          <Link
            href="/login"
            className="rounded-full bg-gold-500 px-8 py-3 font-semibold text-emerald-950 shadow-lg hover:bg-gold-400"
          >
            Log in
          </Link>
          <a
            href="https://quranhub.online"
            className="rounded-full border border-emerald-200 px-8 py-3 font-semibold text-emerald-50 hover:bg-emerald-800"
          >
            Visit quranhub.online
          </a>
        </div>

        <div className="mt-14 grid w-full gap-4 text-left sm:grid-cols-3">
          {[
            { t: "For parents", d: "See your child's progress, attendance and monthly report — all in one place." },
            { t: "For teachers", d: "Your classes, your students, attendance and the monthly report form." },
            { t: "Live classroom", d: "Video, whiteboard, Quran lesson and annotation — all inside the portal." },
          ].map((c) => (
            <div key={c.t} className="rounded-2xl bg-white/10 p-5 backdrop-blur">
              <h2 className="font-semibold text-gold-300">{c.t}</h2>
              <p className="mt-1 text-sm text-emerald-100">{c.d}</p>
            </div>
          ))}
        </div>

        <p className="mt-12 text-sm text-emerald-200">
          WhatsApp +1 917 722 5120 · quranhub.online · info@quranhub.online
        </p>
      </div>
    </main>
  );
}
