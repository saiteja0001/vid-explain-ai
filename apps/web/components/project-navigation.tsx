const steps = [
  { id: "idea", label: "Idea" },
  { id: "storyboard", label: "Storyboard" },
  { id: "video", label: "Video" },
  { id: "media", label: "Media" },
] as const;

export function ProjectNavigation({
  projectId,
  current,
}: {
  projectId: string;
  current: (typeof steps)[number]["id"];
}) {
  return (
    <nav className="project-steps" aria-label="Project workflow">
      {steps.map(({ id, label }) =>
        id === current ? (
          <span key={id} aria-current="step">
            {label}
          </span>
        ) : (
          <a key={id} href={`/projects/${projectId}/${id}`}>
            {label}
          </a>
        ),
      )}
    </nav>
  );
}
