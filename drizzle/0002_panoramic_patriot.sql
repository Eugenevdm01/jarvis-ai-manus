CREATE TABLE `jarvis_conversations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sessionId` varchar(64) NOT NULL,
	`role` enum('user','assistant') NOT NULL,
	`content` text NOT NULL,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `jarvis_conversations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `jarvis_tasks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`title` varchar(255) NOT NULL,
	`description` text,
	`status` enum('pending','in-progress','complete','delegated') NOT NULL DEFAULT 'pending',
	`priority` enum('high','medium','low') NOT NULL DEFAULT 'medium',
	`category` varchar(64) NOT NULL DEFAULT 'general',
	`dueDate` bigint,
	`completedAt` bigint,
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	`source` varchar(64) DEFAULT 'manual',
	`notes` text,
	CONSTRAINT `jarvis_tasks_id` PRIMARY KEY(`id`)
);
