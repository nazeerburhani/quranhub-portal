// Portal settings — constants only, no imports.
// Split out of lib/settings.ts because the admin Settings page is a Client
// Component and lib/settings.ts imports the server-only Supabase client
// (next/headers), which cannot enter the browser bundle.
export interface PortalSettings {
  /** Students wait in the lobby until the teacher admits them. Default on. */
  waiting_room_required: boolean;
  /** Students may draw on the whiteboard unless the teacher turns it off. Default off. */
  student_annotation_default: boolean;
  /** Short note shown in class about recording. */
  recording_consent_note: string;
}

export const SETTINGS_DEFAULTS: PortalSettings = {
  waiting_room_required: true,
  student_annotation_default: false,
  recording_consent_note:
    "This class may be recorded for quality and safeguarding. Recordings are kept for 1 week and reviewed by the admin only.",
};

export const SETTING_KEYS = Object.keys(SETTINGS_DEFAULTS) as (keyof PortalSettings)[];
