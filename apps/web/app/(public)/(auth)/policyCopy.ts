import { POLICY_COPY } from "@moto/shared"
import { authCopy } from "@/components/auth/authCopy"

export const policyCopy = {
  "zh-CN": POLICY_COPY,
  en: {
    navigation: "Policies and guidelines",
    contents: "Contents",
    top: "Back to top",
    login: "Back to sign in",
    draft: "Draft · Not in effect",
    reference: "Related legislation",
    terms: {
      title: authCopy.en.agreementTerms,
      intro: "Welcome to Vultimera. Before you create an account, upload a portrait or spend credits, please read how the imaging workspace works.",
      sections: [
        {
          title: "Using the workspace",
          text: "Upload reference images, write prompts, generate portraits with AI and manage your work in the asset library. Use these images for creative design and visual discussion. They cannot establish a diagnosis, guide treatment or demonstrate actual medical results.",
        },
        {
          title: "Account security",
          text: "Register with a phone number or email address you control. Keep your password private. If you act for an organization, confirm that you have permission. Do not share accounts, bypass human verification or access other people’s assets. If you notice an unfamiliar sign-in or charge, stop the activity, note the time and task ID, and ask your administrator to investigate.",
        },
        {
          title: "Permission to use materials",
          text: "Make sure you can use the reference images, text and likenesses for the intended AI processing. Permission to create a draft does not necessarily cover publication. Before using a result, check likeness rights, copyright, trademarks and commercial licenses. Similar inputs may produce similar results. Exclusivity is not guaranteed.",
        },
        {
          title: "Credits and task settlement",
          text: "Check the model, quantity and credit cost before submitting. The system reserves credits when you submit a task, deducts them on success and releases the reservation on failure or timeout. Check prices and permitted uses separately for store assets and workflow unlocks. Keep your order and task IDs if a charge looks incorrect.",
        },
        {
          title: "AI labels and publication",
          text: "Generated images downloaded from the library may carry an AI label and content ID in file metadata. Some also carry a visible watermark. Even without a visible watermark, disclose AI use when publishing, use the publishing platform’s labeling tool and clearly mark the image or caption as AI-generated. Do not deliberately remove, alter or hide labels.",
        },
        {
          title: "Interruptions and leaving the service",
          text: "Network or model outages may delay or interrupt tasks. Check task status before resubmitting. The library has a capacity limit, so back up work you have permission to keep. When you leave, sign out, secure local copies and delete materials when your permission expires.",
        },
        {
          title: "Changes and disputes",
          text: "If you have concerns about permissions, service or charges, keep relevant records and contact the operator. If discussion does not resolve the issue, complaints and legal proceedings remain available under applicable law. This draft is not in effect. The final agreement needs to identify the operator, contact channels, effective date and notice procedure for significant changes.",
        },
      ],
      reference: "Interim Measures for Generative AI Services",
    },
    privacy: {
      title: authCopy.en.agreementPrivacy,
      intro: "Learn how Vultimera processes account details, portraits and creative work, and what you can do to manage your information.",
      sections: [
        {
          title: "Accounts, sign-in and security",
          text: "Registration requires a nickname, phone number or email address and password. The system stores a password hash. A session cookie keeps you signed in. Device type, IP address, account details and verification results help limit unusual requests. Remember account saves your sign-in ID in this browser. Avoid it on shared devices. When you register, sign in with a code or recover your password by SMS, the active provider (Alibaba Cloud Phone Number Verification Service or Tencent Cloud SMS) receives your phone number and verification code. If you choose email, Tencent Cloud Simple Email Service receives your email address and verification code. During password recovery, your browser briefly stores a single-use reset credential after verification.",
        },
        {
          title: "Portraits and sensitive information",
          text: "To generate a likeness, a model analyzes facial features in your reference image. Identifiable portraits may reveal sensitive biometric or health information. Misuse could expose private details or enable impersonation. Obtain the required separate consent before processing. Without consent, do not submit the image. Tasks that depend on it cannot proceed. The sign-in animation does not activate your camera or collect facial data.",
        },
        {
          title: "Uploads, generation and orders",
          text: "Uploads include the original file, its name, format, size and fingerprint. To run tasks, display results and settle credits, the system records image locations, prompts, model settings, task status, results and sources. Top-ups also involve order IDs, amounts and payment status. Keep medical record numbers, ID numbers and other unrelated details out of filenames and prompts.",
        },
        {
          title: "Service providers",
          text: "Files may use local or object storage, depending on the deployment. Active model providers may receive prompts, reference images and task parameters. Retries may use a different provider. Your chosen payment provider processes top-ups. The operator still needs to disclose the providers, storage locations, cross-border transfers and any use for model training. Avoid uploading sensitive material until these details are clear.",
        },
        {
          title: "Retention and deletion",
          text: "Workspace sessions last up to 30 days. By default, each account keeps its latest 200 generated image records. Check the library for your actual limit. You can delete assets there. Removing a record does not mean all files, backups and provider copies are erased at the same time. Retention and deletion periods for uploads, logs, backups and external copies remain to be confirmed.",
        },
        {
          title: "Children’s information",
          text: "Avoid using photographs of minors. Processing personal information about a child under 14 requires consent from a parent or other legal guardian. Do not upload or publish the image if you cannot verify age, guardianship or the scope of permission.",
        },
        {
          title: "Your rights and how to contact us",
          text: "You may request access, copies, corrections or deletion as provided by law, and withdraw consent where processing depends on it. Your organization’s administrator may help identify the account and tasks. Provide only necessary details. Never send your password or full medical records. The operator still needs to confirm the identity of the data handler, privacy contact, account closure and complaint procedures.",
        },
      ],
      reference: "Personal Information Protection Law of the PRC",
    },
    "ai-guidelines": {
      title: authCopy.en.agreementAiGuidelines,
      intro: "Protect the people in your images from the first upload to publication. Make it easy for viewers to tell real photographs from AI creations.",
      sections: [
        {
          title: "Check permissions first",
          text: "Before uploading a client or model’s photo, explain how it will be processed, why and where it may appear. Obtain the necessary permissions. A photo can be publicly visible and still be protected. Keep work authorized for internal discussion out of promotional displays, social media and advertising.",
        },
        {
          title: "Separate simulations from real cases",
          text: "Use generated images to discuss composition, lighting, makeup and visual style. Never present a simulation as a real before-and-after comparison, follow-up record or testimonial. Do not promise treatment outcomes. Even with an AI label, captions and layouts must not imply real clinical results.",
        },
        {
          title: "Protect identity and privacy",
          text: "Crop out unrelated faces. Cover names, contact information, medical records and location details. Do not impersonate anyone, fabricate endorsements by doctors, patients or public figures, or use face swaps to deceive, humiliate or harass. Never use a minor’s likeness in sexualized or exploitative content.",
        },
        {
          title: "Avoid harmful or infringing content",
          text: "Do not create or circulate scams, pornography, violent threats, hate speech or other unlawful or harmful content. Do not use someone else’s work, marks or logos to suggest a false partnership. Do not evade moderation by splitting prompts, substituting characters or repeatedly modifying images.",
        },
        {
          title: "Keep AI labels visible",
          text: "Preserve source information and AI labels in the original file. Disclose AI use and use the publishing platform’s labeling tool. Add a clear caption such as “AI-generated illustration for visual discussion only” on or next to the image. Check the label again after cropping, combining or converting files.",
        },
        {
          title: "Review and respond to problems",
          text: "Check likenesses, anatomy, text and permissions before publishing. If you discover an error, impersonation or a dispute over consent, pause sharing and remove affected material you control. Save task IDs, links and necessary screenshots. Report through the publishing platform or your administrator without recirculating private images.",
        },
      ],
      reference: "Measures for Labeling AI-Generated Synthetic Content",
    },
  },
} as const
