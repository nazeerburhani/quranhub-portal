"use client";

import { PageHeader } from "@/components/ui";
import ContactsList from "@/components/ContactsList";

// Contacts directory — shared by every role. The list is scoped by RLS:
// admin sees everyone, teachers see their own students + parents, parents see
// only their children's teachers. Presence, Call Now and chat live in ContactsList.
export default function ContactsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Contacts"
        subtitle="The people you can call and message. You only ever see your own teachers, students and parents — never strangers."
      />
      <ContactsList />
    </div>
  );
}
