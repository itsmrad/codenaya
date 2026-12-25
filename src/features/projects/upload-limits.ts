/**
 * Caps for putting a file from the computer into a project.
 *
 * Size and count are decided on the server from the stored blob, never from
 * what the browser reports. Text uses the same 900 KB cap as GitHub import
 * (`MAX_TEXT_FILE_BYTES`): a Convex document is 1 MiB, so a bigger text file
 * is stored as binary instead.
 */
export const MAX_UPLOAD_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 50;
/** Same cap as GitHub import: text above this is stored as a binary blob. */
export const MAX_UPLOAD_TEXT_BYTES = 900 * 1024;

export const SECRET_UPLOAD_REFUSAL =
  "This file looks like it holds secrets. Add keys in Environment variables instead.";

export const uploadTooLargeMessage = () =>
  `Each file must be ${MAX_UPLOAD_FILE_BYTES / 1024 / 1024} MB or smaller.`;

export const uploadTooManyMessage = () =>
  `You can upload at most ${MAX_UPLOAD_FILES} files at a time.`;
