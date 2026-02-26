import SwiftUI

struct ReportView: View {
    let targetType: ReportTargetType
    let targetId: String
    
    @Environment(\.dismiss) private var dismiss
    @State private var selectedReason: ReportReason = .inappropriate
    @State private var details = ""
    @State private var isSubmitting = false
    @State private var errorMessage: String?
    @State private var submitted = false
    
    var body: some View {
        NavigationStack {
            Form {
                if submitted {
                    Section {
                        VStack(spacing: 12) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 48))
                                .foregroundColor(.green)
                            Text("Report Submitted")
                                .font(.headline)
                            Text("Thank you. We'll review this report and take appropriate action.")
                                .font(.subheadline)
                                .foregroundColor(.secondary)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                    }
                } else {
                    Section("Reason") {
                        Picker("Reason", selection: $selectedReason) {
                            ForEach(ReportReason.allCases) { reason in
                                Text(reason.displayName).tag(reason)
                            }
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                    }
                    
                    Section("Details (optional)") {
                        TextField("Describe the issue...", text: $details, axis: .vertical)
                            .lineLimit(3...6)
                    }
                    
                    if let error = errorMessage {
                        Section {
                            Text(error)
                                .foregroundColor(.red)
                                .font(.subheadline)
                        }
                    }
                    
                    Section {
                        Button {
                            submit()
                        } label: {
                            if isSubmitting {
                                HStack {
                                    ProgressView()
                                        .scaleEffect(0.8)
                                    Text("Submitting...")
                                }
                                .frame(maxWidth: .infinity)
                            } else {
                                Text("Submit Report")
                                    .frame(maxWidth: .infinity)
                                    .fontWeight(.semibold)
                            }
                        }
                        .disabled(isSubmitting)
                    }
                }
            }
            .navigationTitle("Report")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(submitted ? "Done" : "Cancel") { dismiss() }
                }
            }
        }
    }
    
    private func submit() {
        guard !isSubmitting else { return }
        isSubmitting = true
        errorMessage = nil
        
        Task {
            do {
                struct ReportResponse: Decodable {
                    let id: String
                    let status: String
                }
                
                let _: ReportResponse = try await APIClient.shared.request(
                    .reportContent(
                        targetType: targetType,
                        targetId: targetId,
                        reason: selectedReason,
                        details: details.isEmpty ? nil : details
                    ),
                    responseType: ReportResponse.self
                )
                
                withAnimation { submitted = true }
            } catch let error as APIError {
                errorMessage = error.localizedDescription
            } catch {
                errorMessage = error.localizedDescription
            }
            
            isSubmitting = false
        }
    }
}
