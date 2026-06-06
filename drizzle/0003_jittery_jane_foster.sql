CREATE TABLE `jarvis_meetings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`title` varchar(255) NOT NULL,
	`rawTranscript` text NOT NULL,
	`summary` text,
	`actionItems` text,
	`attendees` text,
	`clientRequests` text,
	`projectPlan` text,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `jarvis_meetings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `jarvis_people` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(255) NOT NULL,
	`type` enum('team','client','lead','partner','other') NOT NULL DEFAULT 'other',
	`role` varchar(255),
	`company` varchar(255),
	`notes` text,
	`lastMentioned` bigint,
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `jarvis_people_id` PRIMARY KEY(`id`)
);
