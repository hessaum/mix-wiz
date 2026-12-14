// Study route module (SPEC §1.5, §2.3; lazy-loaded by app/routes.tsx): binds the router to the StudyPage controller
// (kit/StudyWorkspace), which owns data loading, the line, the Study hotkeys and the picker / spot-finder overlays.
// Owner: WP2.
import { useRouter } from '@app';
import { StudyPage } from '@kit/nav';

export default function StudyRoute() {
  const { route, navigate, global, entry } = useRouter();
  if (route.area !== 'study') return null;
  return <StudyPage route={route} navigate={navigate} global={global} entry={entry} />;
}
