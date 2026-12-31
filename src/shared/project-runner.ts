import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '../context.ts';
import type { Folder } from '../folder.ts';
import type { Mount } from '../mount.ts';
import type { SharedUserFiles } from '../shared-user-files.ts';
import type { StateConsumer } from '../state-consumer.ts';
import type { StateProducer } from '../state-producer.ts';
import type { StopContext } from '../stop-context.ts';
import type { AppNews } from './app-news.ts';
import { FileMirror } from './file-mirror.ts';
import { FileTree } from './file-tree.ts';
import { FolderWatcher } from './folder-watcher.ts';
import { JsonFile } from './json-file.ts';
import { PackageFolders } from './package-folders.ts';
import type { PageContent } from './page-content.ts';
import type { PipelineState } from './pipeline-state.ts';
import { ProgramStarter } from './program-starter.ts';
import type { ProjectApp } from './project-app.ts';
import { ProjectChain } from './project-chain.ts';
import { ProjectContexts } from './project-contexts.ts';
import { ProjectLog } from './project-log.ts';
import type { ProjectMessage } from './project-message.ts';
import { ProjectMessages } from './project-messages.ts';
import { ProjectPage } from './project-page.ts';
import { ProjectPipeline } from './project-pipeline.ts';
import { ProjectPlace } from './project-place.ts';
import { ReleaseGiver } from './release-giver.ts';
import { ReleaseStore } from './release-store.ts';
import { TestCollector } from './test-collector.ts';
import { TestRunner } from './test-runner.ts';
import { UsedReleases } from './used-releases.ts';

/**
 * Runs one app of the project: creates the classes of the shared code, connects them, and gives each request and message
 * to the right one.
 */
export class ProjectRunner {
  readonly #app: ProjectApp;
  readonly #mount: Mount;
  readonly #name: string;
  readonly #files: string;
  readonly #log = new ProjectLog(200, console);
  readonly #programs = new ProgramStarter();
  readonly #page = new ProjectPage();
  readonly #chain = new ProjectChain(['gunesis-core', 'gunesis-shard', 'gunesis-shard-manager', 'gunesis-godot', 'gunesis-blender']);
  readonly #stopping = new AbortController();
  readonly #contexts: ProjectContexts;
  readonly #used: UsedReleases;
  readonly #giver: ReleaseGiver;
  readonly #pipeline: ProjectPipeline;
  readonly #place: ProjectPlace;
  readonly #watcher: FolderWatcher;
  readonly #ready: Promise<void>;
  readonly #messages: ProjectMessages;

  constructor(app: ProjectApp, mount: Mount, incoming: StateConsumer, channel: StateProducer<string>, work: Folder, shared: SharedUserFiles) {
    const inside = (name: string): string => join(work.path, name), tree = new FileTree();
    this.#app = app;
    this.#mount = mount;
    this.#files = inside('files');
    const packages = new PackageFolders(fileURLToPath(new URL('../../package.json', import.meta.url)), inside('packages'), tree, new JsonFile(inside('packages.json'), {}));
    this.#name = packages.app().name;
    const store = new ReleaseStore(inside('releases'), tree);
    this.#contexts = new ProjectContexts(inside('user'));
    this.#messages = new ProjectMessages(this.#name, incoming, channel, this.#contexts);
    this.#giver = new ReleaseGiver(shared, store, app.gives ?? [], new JsonFile(inside('given.json'), { given: [] }), 3000);
    this.#used = new UsedReleases(app.uses ?? [], inside('used'), tree, this.#messages, shared, this.#giver, new JsonFile(inside('used.json'), {}));
    this.#pipeline = new ProjectPipeline(
      app, work.path, tree,
      new FileMirror(tree, this.#files, inside('mirror'), app.ignores ?? [], new JsonFile(inside('mirror.json'), { files: {} })),
      packages, this.#used, store, this.#programs,
      new TestCollector(app, tree), new TestRunner(this.#programs, tree, inside('scratch')),
      this.#contexts, new JsonFile<PipelineState>(inside('state.json'), { paused: false, long: {} }), this.#log,
      () => void this.#tell(false),
    );
    this.#place = new ProjectPlace(this.#files, inside('kept'), this.#programs, this.#pipeline, store, this.#messages, this.#contexts, this.#log);
    this.#watcher = new FolderWatcher(this.#files, 1000, this.#log);
    this.#ready = this.#start(work.path, tree);
    // Every request waits for this, and then gets the error.
    this.#ready.catch((error) => this.#log.line(`The app could not start: ${(error as Error).stack}`));
  }

  async handle(context: Context): Promise<Response> {
    await this.#ready;
    const message = await this.#messages.receive(context);
    if (message !== undefined) return this.#answer(context, message);
    await this.#contexts.opened(context);
    const { request } = context, url = new URL(request.url), base = this.#mount.pathUrl.pathname;
    const path = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
    if (request.method === 'POST') return this.#press(request, path, url.searchParams);
    if (request.method !== 'GET' || !['', 'content'].includes(path)) return new Response('There is nothing here', { status: 404 });
    const content = await this.#content();
    return new Response(path === '' ? this.#page.whole(content) : this.#page.content(content), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }

  async stop(context: StopContext): Promise<void> {
    this.#watcher.stop();
    this.#stopping.abort(new Error('the app is stopping'));
    const news: AppNews = { status: { kind: 'closed', line: 'Closed' }, release: this.#pipeline.release?.number, address: this.#mount.pathUrl.href, asks: false };
    // Some seconds are left for what follows the end of the programs.
    const seconds = Math.max(1, Math.min(15, context.gracePeriod / 1000 - 4));
    await Promise.all([this.#messages.tell(context, news), this.#pipeline.stop(), this.#programs.stop(seconds)]);
  }

  async #start(folder: string, tree: FileTree): Promise<void> {
    for (const name of ['files', 'mirror', 'kept']) await mkdir(join(folder, name), { recursive: true });
    await tree.empty(join(folder, 'scratch'));
    if (this.#app.build !== undefined) this.#watcher.start(() => this.#pipeline.look());
    await this.#pipeline.start();
    void this.#tell(true);
  }

  /** Tells the others what this app is doing. They look for a new release by themselves then. */
  async #tell(asks: boolean): Promise<void> {
    try {
      const context = await this.#contexts.current(this.#stopping.signal), { status, release } = this.#pipeline;
      await this.#messages.tell(context, { status, release: release?.number, address: this.#mount.pathUrl.href, asks } satisfies AppNews);
    } catch {
      // The app is stopping.
    }
  }

  async #answer(context: Context, message: ProjectMessage): Promise<Response> {
    if (!this.#messages.understands(message)) return this.#messages.refuse('another version of the shared code');
    try {
      switch (message.kind) {
        case 'state': {
          const news = this.#chain.hear(message.from, message.data);
          if (news?.asks) void this.#tell(false);
          if (news?.release !== undefined && this.#used.uses(message.from) && this.#used.number(message.from) !== news.release) this.#pipeline.look(message.from);
          return this.#messages.answer(null);
        }
        case 'release':
          return this.#messages.answer(await this.#giver.offer(context, this.#pipeline.release, () => void this.#tell(false)));
        case 'command':
        case 'query':
          if (this.#app.answer === undefined || typeof message.name !== 'string') return this.#messages.refuse('it answers nothing');
          return this.#messages.answer(await this.#app.answer({ kind: message.kind, name: message.name, input: message.data, from: message.from }, this.#place));
        default:
          return this.#messages.refuse('it does not know this kind of message');
      }
    } catch (error) {
      return this.#messages.refuse((error as Error).message);
    }
  }

  async #press(request: Request, path: string, values: URLSearchParams): Promise<Response> {
    // Another page that the user has open must not press a button here.
    if (!['same-origin', 'none', null].includes(request.headers.get('sec-fetch-site'))) return new Response('Not from another page', { status: 403 });
    switch (path) {
      case 'pause':
      case 'resume':
        await this.#pipeline.pause(path === 'pause');
        break;
      case 'again':
        this.#pipeline.again();
        break;
      case 'end':
        void this.#programs.running().find(({ id }) => String(id) === values.get('id'))?.finish();
        break;
      case 'do': {
        const name = values.get('name') ?? '';
        try {
          await this.#app.answer?.({ kind: 'command', name, input: undefined, from: undefined }, this.#place);
        } catch (error) {
          this.#log.line(`"${name}" did not work: ${(error as Error).message}`);
        }
        break;
      }
      default:
        return new Response('There is nothing here', { status: 404 });
    }
    return new Response(null, { status: 303, headers: { location: this.#mount.pathUrl.href } });
  }

  async #content(): Promise<PageContent> {
    const app = this.#name, { status, state, held, release } = this.#pipeline;
    const own = { app, news: { status, release: release?.number, address: '', asks: false } };
    const others = this.#chain.list();
    const parts = await this.#app.page?.(this.#place).catch((error: Error) => [{ title: 'This part of the page could not be made', lines: [error.message] }]);
    return {
      app, status, state, held, release,
      builds: this.#app.build !== undefined,
      chain: others.some((one) => one.app === app) ? others.map((one) => one.app === app ? own : one) : [...others, own],
      programs: this.#programs.running(),
      warnings: this.#messages.misunderstandings(),
      files: this.#files,
      parts: parts ?? [],
      log: this.#log.lines(),
    };
  }
}
