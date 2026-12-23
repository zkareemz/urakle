import { Fragment, memo } from "react";
import { MentionChip, type MentionSources } from "./mention-chip.tsx";
import { chipMark } from "./message-draft.ts";
import { mentionsIn } from "./sent-mentions.ts";

export const MessageText = memo(function MessageText({ prompt, ...sources }: MentionSources & { prompt: string }) {
  const { text, chips } = mentionsIn(prompt, sources.skills, sources.agents);
  return text.split(chipMark).map((part, index) => {
    const chip = chips[index - 1];
    return (
      <Fragment key={index}>
        {chip && <MentionChip chip={chip} {...sources} />}
        {part}
      </Fragment>
    );
  });
});
