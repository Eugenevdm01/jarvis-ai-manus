CREATE TABLE `jarvis_skills` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(100) NOT NULL,
	`category` varchar(50) NOT NULL,
	`description` text NOT NULL,
	`enabled` tinyint NOT NULL DEFAULT 1,
	`config` text,
	`lastUsed` bigint,
	`usageCount` int NOT NULL DEFAULT 0,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `jarvis_skills_id` PRIMARY KEY(`id`),
	CONSTRAINT `jarvis_skills_name_unique` UNIQUE(`name`)
);
--> statement-breakpoint
CREATE TABLE `project_bridges` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(100) NOT NULL,
	`url` varchar(500) NOT NULL,
	`apiKey` varchar(500),
	`lastSync` bigint,
	`dataSnapshot` text,
	`enabled` tinyint NOT NULL DEFAULT 1,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `project_bridges_id` PRIMARY KEY(`id`)
);
