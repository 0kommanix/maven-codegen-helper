import * as vscode from 'vscode';
import * as path from 'path';

/** The build-helper-maven-plugin XML snippet to inject (includes closing </plugins> tag). */
const BUILD_HELPER_PLUGIN_SNIPPET =
`    <plugin>
                <!-- a hint for IDEs to add the java sources to the classpath -->
                <groupId>org.codehaus.mojo</groupId>
                <artifactId>build-helper-maven-plugin</artifactId>
                <version>3.4.0</version>
                <executions>
                    <execution>
                        <?m2e execute onConfiguration,onIncremental?>
                        <id>add-source</id>
                        <phase>generate-sources</phase>
                        <goals>
                            <goal>add-source</goal>
                        </goals>
                        <configuration>
                            <sources>
                                <source>target/generated-sources/swagger/src/main/java</source>
                            </sources>
                        </configuration>
                    </execution>
                </executions>
            </plugin>
        </plugins>`;

export function activate(context: vscode.ExtensionContext): void {
    // Run the check on activation (workspace opened)
    checkAllWorkspacePoms();

    // Register an explicit command so users can re-run the check manually
    const disposable = vscode.commands.registerCommand(
        'mavenCodegenHelper.checkProjects',
        () => checkAllWorkspacePoms()
    );
    context.subscriptions.push(disposable);

    // Also watch for pom.xml file saves to re-check
    const watcher = vscode.workspace.onDidSaveTextDocument((doc) => {
        if (path.basename(doc.uri.fsPath) === 'pom.xml') {
            checkPomFile(doc.uri);
        }
    });
    context.subscriptions.push(watcher);
}

export function deactivate(): void {
    // nothing to clean up
}

/**
 * Finds all pom.xml files in the workspace and checks each one.
 */
async function checkAllWorkspacePoms(): Promise<void> {
    const pomFiles = await vscode.workspace.findFiles('**/pom.xml');
    for (const pomUri of pomFiles) {
        await checkPomFile(pomUri);
    }
}

/**
 * Checks a single pom.xml:
 * - Has swagger-codegen-maven-plugin?
 * - Missing build-helper-maven-plugin?
 * If both conditions are true, shows a toast offering to add it.
 */
async function checkPomFile(pomUri: vscode.Uri): Promise<void> {
    const content = (await vscode.workspace.fs.readFile(pomUri)).toString();

    const hasSwaggerCodegen = content.includes('swagger-codegen-maven-plugin');
    const hasBuildHelper = content.includes('build-helper-maven-plugin');

    if (hasSwaggerCodegen && !hasBuildHelper) {
        const action = await vscode.window.showWarningMessage(
            'This Maven project contains generated code. This is currently not supported by the Maven plugin. Modify pom.xml in order for the generated code to be added to the classpath.',
            'Modify POM',
            'Cancel'
        );

        if (action === 'Modify POM') {
            await addBuildHelperPlugin(pomUri, content);
        }
    }
}

/**
 * Inserts the build-helper-maven-plugin snippet by replacing the first </plugins>
 * closing tag with the snippet (which includes its own </plugins>).
 * After modifying the POM, triggers a Maven reload and offers to run Swagger codegen.
 */
async function addBuildHelperPlugin(pomUri: vscode.Uri, content: string): Promise<void> {
    const newContent = content.replace('</plugins>', BUILD_HELPER_PLUGIN_SNIPPET);

    const encoder = new TextEncoder();
    await vscode.workspace.fs.writeFile(pomUri, encoder.encode(newContent));

    // Trigger "Reload all maven projects" task
    await triggerMavenReload();

    // Offer to run Swagger codegen (message doubles as success confirmation)
    await offerSwaggerCodegen(pomUri);
}

/**
 * Triggers the "Reload all maven projects" task via the Maven for Java extension command.
 */
async function triggerMavenReload(): Promise<void> {
    try {
        await vscode.commands.executeCommand('java.projectConfiguration.update');
    } catch {
        // Fallback: try the Maven extension's explicit reload command
        try {
            await vscode.commands.executeCommand('maven.explorer.refresh');
        } catch {
            vscode.window.showWarningMessage(
                'Could not reload Maven projects automatically. Please reload manually.'
            );
        }
    }
}

/**
 * Shows a toast confirming the POM modification and offering to run Swagger codegen
 * (mvn generate-sources). If the user clicks "Run Swagger codegen", executes the Maven
 * command as a VS Code task.
 */
async function offerSwaggerCodegen(pomUri: vscode.Uri): Promise<void> {
    const action = await vscode.window.showInformationMessage(
        'Modified POM successfully. Run Swagger codegen to generate sources?',
        'Run Swagger codegen',
        'Skip'
    );

    if (action === 'Run Swagger codegen') {
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(pomUri);
        const cwd = workspaceFolder
            ? workspaceFolder.uri.fsPath
            : path.dirname(pomUri.fsPath);

        const task = new vscode.Task(
            { type: 'shell' },
            workspaceFolder ?? vscode.TaskScope.Workspace,
            'Swagger Codegen',
            'maven',
            new vscode.ShellExecution('mvn generate-sources', { cwd })
        );

        await vscode.tasks.executeTask(task);
    }
}
