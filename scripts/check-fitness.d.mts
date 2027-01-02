export interface FitnessIssue {
	readonly rule: string;
	readonly file: string;
	readonly line?: number;
	readonly message: string;
}

export function checkFileLinks(pluginDir: string): FitnessIssue[];
export function checkSourceFitness(pluginDir: string): FitnessIssue[];
export function checkPluginFitness(pluginDir: string): FitnessIssue[];
