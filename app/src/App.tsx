import { useEffect } from 'react';
import { HashRouter, Route, Routes } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { lazyScreen } from './components/lazyScreen';
import { StudyProvider, useStudy } from './state/study';
import { applyAppearance } from './appearance';
import { UpdateToast } from './components/UpdateToast';
import { startAutoSync } from './sync/sync';

const HomePage = lazyScreen(() => import('./pages/HomePage'));
const PracticeSetupPage = lazyScreen(() => import('./pages/PracticeSetupPage'));
const PracticeSessionPage = lazyScreen(() => import('./pages/PracticeSessionPage'));
const MockPage = lazyScreen(() => import('./pages/MockPage'));
const MockSessionPage = lazyScreen(() => import('./pages/MockSessionPage'));
const MockResultPage = lazyScreen(() => import('./pages/MockResultPage'));
const BasicsPage = lazyScreen(() => import('./pages/BasicsPage'));
const RoadmapPage = lazyScreen(() => import('./pages/RoadmapPage'));
const CoursePage = lazyScreen(() => import('./pages/CoursePage'));
const UnitPage = lazyScreen(() => import('./pages/CoursePage').then((m) => ({ default: m.UnitPage })));
const LessonPage = lazyScreen(() => import('./pages/LessonPage'));
const ReviewPage = lazyScreen(() => import('./pages/ReviewPage'));
const LastReviewPage = lazyScreen(() => import('./pages/LastReviewPage'));
const FlashcardsPage = lazyScreen(() => import('./pages/FlashcardsPage'));
const ReadinessPage = lazyScreen(() => import('./pages/ReadinessPage'));
const ServicesPage = lazyScreen(() => import('./pages/ServicesPage'));
const ServiceDetailPage = lazyScreen(() => import('./pages/ServiceDetailPage'));
const ComparePage = lazyScreen(() => import('./pages/ComparePage'));
const GlossaryPage = lazyScreen(() => import('./pages/GlossaryPage'));
const DocsPage = lazyScreen(() => import('./pages/DocsPage'));
const DocPage = lazyScreen(() => import('./pages/DocsPage').then((m) => ({ default: m.DocPage })));
const AnalysisPage = lazyScreen(() => import('./pages/AnalysisPage'));
const DrillPage = lazyScreen(() => import('./pages/DrillPage'));
const SettingsPage = lazyScreen(() => import('./pages/SettingsPage'));
const AboutPage = lazyScreen(() => import('./pages/AboutPage'));
const MenuPage = lazyScreen(() => import('./pages/MenuPage'));
const NotFoundPage = lazyScreen(() => import('./pages/NotFoundPage'));
const DiagramPage = lazyScreen(() => import('./pages/DiagramPage'));
const DiagramsPage = lazyScreen(() => import('./pages/DiagramPage').then((m) => ({ default: m.DiagramsPage })));
const ArtifactPage = lazyScreen(() => import('./pages/ArtifactPage'));
const SimsPage = lazyScreen(() => import('./pages/SimsPage'));
const SimulatorPage = lazyScreen(() => import('./pages/SimsPage').then((m) => ({ default: m.SimulatorPage })));
const SimScenarioPage = lazyScreen(() => import('./pages/SimsPage').then((m) => ({ default: m.SimScenarioPage })));
const ArtifactsPage = lazyScreen(() => import('./pages/ArtifactPage').then((m) => ({ default: m.ArtifactsPage })));
const LabPage = lazyScreen(() => import('./pages/LabPage'));
const LabsPage = lazyScreen(() => import('./pages/LabPage').then((m) => ({ default: m.LabsPage })));
const PatternPage = lazyScreen(() => import('./pages/PatternPage'));
const PatternsPage = lazyScreen(() => import('./pages/PatternPage').then((m) => ({ default: m.PatternsPage })));

function Appearance() {
  const { settings } = useStudy();
  useEffect(() => {
    applyAppearance(settings.theme, settings.fontSize);
  }, [settings.theme, settings.fontSize]);
  return null;
}

// 起動時の処理: ブラウザがデータを勝手に消さないよう永続化を求め（結果は設定画面で表示する）、同期を始める
function BackgroundTasks() {
  useEffect(() => {
    void navigator.storage?.persist?.().catch(() => false);
  }, []);
  // 同期（トークンがあるときだけ動く）
  useEffect(() => startAutoSync(), []);
  return null;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="practice" element={<PracticeSetupPage />} />
        <Route path="session/:id" element={<PracticeSessionPage />} />
        <Route path="mock" element={<MockPage />} />
        <Route path="mock/session/:id" element={<MockSessionPage />} />
        <Route path="mock/result/:id" element={<MockResultPage />} />
        <Route path="basics" element={<BasicsPage />} />
        <Route path="roadmap" element={<RoadmapPage />} />
        <Route path="course" element={<CoursePage />} />
        <Route path="course/:unitId" element={<UnitPage />} />
        <Route path="lessons/:id" element={<LessonPage />} />
        <Route path="review" element={<ReviewPage />} />
        <Route path="last-review" element={<LastReviewPage />} />
        <Route path="flashcards" element={<FlashcardsPage />} />
        <Route path="readiness" element={<ReadinessPage />} />
        <Route path="services" element={<ServicesPage />} />
        <Route path="services/compare/:id" element={<ComparePage />} />
        <Route path="services/:id" element={<ServiceDetailPage />} />
        <Route path="glossary" element={<GlossaryPage />} />
        <Route path="docs" element={<DocsPage />} />
        <Route path="docs/:id" element={<DocPage />} />
        <Route path="analysis" element={<AnalysisPage />} />
        <Route path="drill" element={<DrillPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="about" element={<AboutPage />} />
        <Route path="menu" element={<MenuPage />} />
        <Route path="diagrams" element={<DiagramsPage />} />
        <Route path="diagrams/:id" element={<DiagramPage />} />
        <Route path="artifacts" element={<ArtifactsPage />} />
        <Route path="artifacts/:id" element={<ArtifactPage />} />
        <Route path="sims" element={<SimsPage />} />
        <Route path="sims/:sim" element={<SimulatorPage />} />
        <Route path="sims/:sim/:id" element={<SimScenarioPage />} />
        <Route path="labs" element={<LabsPage />} />
        <Route path="labs/:id" element={<LabPage />} />
        <Route path="patterns" element={<PatternsPage />} />
        <Route path="patterns/:id" element={<PatternPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    // 記録の読み取り（StudyProvider）に失敗したときも、空の画面にしない
    <ErrorBoundary outermost>
      <StudyProvider>
        <Appearance />
        <BackgroundTasks />
        <HashRouter>
          <AppRoutes />
        </HashRouter>
        <UpdateToast />
      </StudyProvider>
    </ErrorBoundary>
  );
}
