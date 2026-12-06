import { PageCrumbs } from "../components/PageTitle";
import { PullRequestActions, PullRequestPage } from "../components/PullRequestPage";
import { TopBar } from "../components/TopBar";
import { useRouter } from "../lib/router";

/** One pull request as a screen of its own, under the way back to the list. */
export function PullRequestView({ projectId, number }: { projectId: string; number: number }) {
  const navigate = useRouter((s) => s.navigate);
  return (
    <>
      <TopBar actions={<PullRequestActions projectId={projectId} number={number} />}>
        <PageCrumbs parent="Pull requests" onParent={() => navigate({ view: "pulls" })}>
          <span className="truncate">#{number}</span>
        </PageCrumbs>
      </TopBar>
      <PullRequestPage projectId={projectId} number={number} />
    </>
  );
}
